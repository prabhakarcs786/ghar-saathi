"""Bridge tests with a scripted stand-in for Gemini Live: no network, no API key."""
import asyncio
import contextlib
import json
import threading
import time
from collections.abc import Callable
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock

import pytest
from fastapi.testclient import TestClient
from google.genai import types

from app import live as live_module
from app.desk import Desk
from app.main import create_app

ORIGIN = {'origin': 'http://127.0.0.1:5173'}
Step = Callable[['FakeLive'], types.LiveServerMessage | None]


def heard(text: str) -> Step:
    return lambda _: types.LiveServerMessage(server_content=types.LiveServerContent(input_transcription=types.Transcription(text=text)))


def calls(*items: tuple[str, dict[str, Any] | Callable[['FakeLive'], dict[str, Any]]]) -> Step:
    def build(fake: 'FakeLive') -> types.LiveServerMessage:
        made = [types.FunctionCall(id=f'call-{fake.next_id()}', name=name, args=args(fake) if callable(args) else args) for name, args in items]
        return types.LiveServerMessage(tool_call=types.LiveServerToolCall(function_calls=made))
    return build


def says(text: str) -> Step:
    content = types.Content(role='model', parts=[types.Part(inline_data=types.Blob(data=b'\x01\x00' * 240, mime_type='audio/pcm;rate=24000'))])
    return lambda _: types.LiveServerMessage(server_content=types.LiveServerContent(model_turn=content, output_transcription=types.Transcription(text=text)))


def done() -> Step:
    return lambda _: types.LiveServerMessage(server_content=types.LiveServerContent(turn_complete=True))


WAIT = 'wait-for-tool-response'
CUSTOMER = 'wait-for-customer'


def test_finished_restaurant_search_is_spoken_and_leaves_the_call_open():
    from app.browser_agent import REAL

    async def scenario():
        desk, live = Desk(':memory:'), FakeLive([])
        session = desk.start_session('English', 'Gurugram')['id']
        desk.web_started(session, 'District', 'Find Shri Ram Dhaba in Gurugram')
        call = live_module.Call(AsyncMock(), desk, live, session, 'English', 'Gurugram')
        call.web_session, call.web_site = session, REAL['district']
        summary = 'You looked at the Shri Ram Dhaba branches on Sohna Road and in Sector 37.'
        await call.on_web({'type': 'done', 'browsed': True, 'summary': summary})
        result = desk.session(session)
        assert result['phase'] == 'listening' and result['events'][-1]['tool'] == 'website_search'
        assert summary in live.notes[-1] and 'check with the partner' not in live.notes[-1]
        assert not desk.bookings()
    asyncio.run(scenario())


class FakeLive:
    """Plays a script; pauses after each tool call until the bridge answers, like a BLOCKING tool."""

    def __init__(self, script: list[Any]):
        self.script = script
        self.responses: list[types.FunctionResponse] = []
        self.audio: list[bytes] = []
        self.texts: list[str] = []
        self.notes: list[str] = []
        self.answered = asyncio.Event()
        self.customer = asyncio.Event()
        self.ids = 0

    def next_id(self) -> int:
        self.ids += 1
        return self.ids

    def token(self) -> str:
        return next(item.response['confirmation_token'] for item in reversed(self.responses) if item.response and 'confirmation_token' in item.response)

    async def receive(self):
        while self.script:
            step = self.script.pop(0)
            if step == WAIT:
                await self.answered.wait()
                self.answered.clear()
            elif step == CUSTOMER:
                await self.customer.wait()
                self.customer.clear()
            elif message := step(self):
                yield message
        await asyncio.Event().wait()

    async def send_tool_response(self, function_responses: list[types.FunctionResponse]) -> None:
        self.responses.extend(function_responses)
        self.answered.set()

    async def send_realtime_input(self, audio: types.Blob | None = None, text: str | None = None, audio_stream_end: bool | None = None) -> None:
        if audio:
            self.audio.append(audio.data or b'')
        if text:
            self.texts.append(text)
            self.customer.set()

    async def send_client_content(self, turns: list[dict[str, Any]], turn_complete: bool) -> None:
        self.notes.append(turns[0]['parts'][0]['text'])
        self.customer.set()


def connector(fake: FakeLive):
    @contextlib.asynccontextmanager
    async def connect(config: dict[str, Any]):
        connect.config = config
        yield fake
    return connect


def run_call(desk: Desk, fake: FakeLive, actions: Callable[[Any], None] | None = None, until: str = 'turn_complete', turns: int = 1,
             start: dict[str, Any] | None = None) -> tuple[list[dict[str, Any]], list[bytes]]:
    events: list[dict[str, Any]] = []
    audio: list[bytes] = []
    client = TestClient(create_app(desk, coordinator_key='k', connect=connector(fake)))
    with client.websocket_connect('/api/live', headers=ORIGIN) as ws:
        ws.send_json({'language': 'Hinglish', 'area': 'Indiranagar', **(start or {})})
        seen = 0
        while seen < turns:
            message = ws.receive()
            if message.get('bytes') is not None:
                audio.append(message['bytes'])
                continue
            event = json.loads(message['text'])
            events.append(event)
            if event['type'] == 'error':
                break
            if event['type'] == 'ready' and actions:
                actions(ws)
            if event['type'] == until:
                seen += 1
        ws.send_json({'type': 'stop'})
    return events, audio


def booking_script(answer: str) -> list[Any]:
    return [
        heard('Geyser leak ho raha hai, aaj shaam 6 baje... nahi nahi, 5 baje.'),
        calls(('classify_issue', {'description': 'Geyser is leaking', 'category': 'Plumbing'})), WAIT,
        calls(('check_duplicate', {}), ('find_providers', {}), ('get_quote', {})), WAIT,
        calls(('propose_booking', {'slot': 'Today, 5–6 PM'})), WAIT,
        says('Ravi Kumar, aaj 5 se 6 baje, Indiranagar, ₹350 se ₹550. Confirm kar doon?'), done(),
        heard(answer),
        calls(('confirm_booking', lambda fake: {'confirmation_token': fake.token()})), WAIT,
        says('Ho gaya, booking pakki hai.'), done(),
    ]


def test_a_spoken_booking_runs_every_tool_on_the_server_and_the_token_never_reaches_the_browser():
    desk = Desk(':memory:')
    fake = FakeLive(booking_script('Haan, confirm karo'))
    events, audio = run_call(desk, fake, actions=lambda ws: ws.send_bytes(b'\x00\x00' * 1600), turns=2)
    [booking] = desk.bookings()
    assert (booking['status'], booking['provider'], booking['slot'], booking['language']) == ('Booked', 'Ravi Kumar', 'Today, 5–6 PM', 'Hinglish')
    tools = [event['name'] for event in events if event['type'] == 'tool']
    assert tools == ['classify_issue', 'check_duplicate', 'find_providers', 'get_quote', 'propose_booking', 'confirm_booking']
    token = fake.token()
    assert all(token not in json.dumps(event) for event in events)
    assert fake.audio == [b'\x00\x00' * 1600] and audio and all(len(chunk) == 480 for chunk in audio)
    finals = [(event['who'], event['text']) for event in events if event['type'] == 'caption' and event['final']]
    assert finals[0] == ('customer', 'Geyser leak ho raha hai, aaj shaam 6 baje... nahi nahi, 5 baje.')
    assert ('customer', 'Haan, confirm karo') in finals and ('agent', 'Ho gaya, booking pakki hai.') in finals
    assert any(event['type'] == 'latency' and event['ms'] >= 0 for event in events)
    turns = [(turn['who'], turn['text']) for turn in desk.session(booking['id'])['turns']]
    assert turns.index(('customer', 'Haan, confirm karo')) < len(turns) - 1
    assert events[0]['type'] == 'ready'
    agent_turns = [turn for turn in desk.session(booking['id'])['turns'] if turn['who'] == 'agent']
    assert agent_turns and all(turn['latency_ms'] is not None and turn['latency_ms'] >= 0 for turn in agent_turns)
    snapshots = [event['session'] for event in events if event['type'] == 'session']
    assert snapshots[-1]['phase'] == 'confirmed' and snapshots[-1]['turns'][-1]['text'] == 'Ho gaya, booking pakki hai.'


def test_the_model_cannot_book_when_the_customer_did_not_say_yes():
    desk = Desk(':memory:')
    fake = FakeLive(booking_script('Nahi, abhi nahi'))
    events, _ = run_call(desk, fake, turns=2)
    assert desk.bookings() == []
    [confirm] = [event for event in events if event['type'] == 'tool' and event['name'] == 'confirm_booking']
    assert 'not clearly said yes' in confirm['result']['error']
    assert 'not clearly said yes' in fake.responses[-1].response['error']


def test_a_noisy_line_does_not_accept_a_yes():
    desk = Desk(':memory:')
    fake = FakeLive(booking_script('Haan'))
    run_call(desk, fake, actions=lambda ws: ws.send_json({'type': 'noise', 'level': 0.6}), turns=2)
    assert desk.bookings() == []
    assert 'not clearly said yes' in fake.responses[-1].response['error']


def test_typed_text_is_recorded_as_the_customer_and_forwarded():
    desk = Desk(':memory:')
    fake = FakeLive([CUSTOMER, says('Kaunsi service chahiye?'), done()])
    events, _ = run_call(desk, fake, actions=lambda ws: ws.send_json({'type': 'text', 'text': 'Mujhe madad chahiye'}))
    assert fake.texts == ['Mujhe madad chahiye']
    session_id = events[0]['session']['id']
    assert [(turn['who'], turn['text']) for turn in desk.session(session_id)['turns']] == [('customer', 'Mujhe madad chahiye'), ('agent', 'Kaunsi service chahiye?')]


def test_a_coordinator_decision_is_passed_back_to_the_conversation(monkeypatch):
    monkeypatch.setattr(live_module, 'APPROVAL_POLL_S', 0.05)
    desk = Desk(':memory:')
    fake = FakeLive([
        heard('AC compressor badalna hai'),
        calls(('classify_issue', {'description': 'AC compressor replacement', 'category': 'AC service'}), ('check_duplicate', {}), ('find_providers', {}), ('get_quote', {})), WAIT,
        says('Coordinator estimate check kar rahe hain.'), done(),
        CUSTOMER,
        says('Estimate approve ho gaya.'), done(),
    ])

    def approve(ws: Any) -> None:
        def later() -> None:
            while not desk.approvals():
                time.sleep(0.02)
            desk.decide_approval(desk.approvals()[0]['id'], True, 4200, 5200)
        threading.Thread(target=later, daemon=True).start()

    run_call(desk, fake, actions=approve, turns=2)
    assert len(fake.notes) == 1 and 'approved at ₹4,200 – ₹5,200' in fake.notes[0]


def test_untrusted_origins_bad_starts_and_busy_lines_are_refused(monkeypatch):
    desk = Desk(':memory:')
    client = TestClient(create_app(desk, connect=connector(FakeLive([]))))
    with pytest.raises(Exception):
        with client.websocket_connect('/api/live', headers={'origin': 'http://evil.example'}) as ws:
            ws.receive_json()
    with client.websocket_connect('/api/live', headers=ORIGIN) as ws:
        ws.send_json({'language': 'Klingon', 'area': 'Indiranagar'})
        assert ws.receive_json() == {'type': 'error', 'message': 'Unsupported language or service area.'}
    monkeypatch.setenv('GHARSAATHI_MAX_CALLS', '0')
    busy = TestClient(create_app(desk, connect=connector(FakeLive([]))))
    with busy.websocket_connect('/api/live', headers=ORIGIN) as ws:
        ws.send_json({'language': 'Tamil', 'area': 'Indiranagar'})
        assert ws.receive_json()['message'] == 'All lines are busy. Please try again in a minute.'
    assert desk.sessions() == []


def test_a_caller_hanging_up_mid_reply_is_handled_and_their_words_are_kept():
    desk = Desk(':memory:')
    fake = FakeLive([heard('Fan kaam nahi kar raha'), says('Ek second...')])
    client = TestClient(create_app(desk, connect=connector(fake)))
    with client.websocket_connect('/api/live', headers=ORIGIN) as ws:
        ws.send_json({'language': 'Hinglish', 'area': 'Indiranagar'})
        session_id = ws.receive_json()['session']['id']
        while ws.receive().get('bytes') is None:
            pass
    deadline = time.time() + 2
    while time.time() < deadline and not desk.session(session_id)['turns']:
        time.sleep(0.05)
    assert [turn['text'] for turn in desk.session(session_id)['turns']][0] == 'Fan kaam nahi kar raha'


def test_the_deployed_site_can_call_its_own_backend_without_listing_its_url():
    desk = Desk(':memory:')
    client = TestClient(create_app(desk, connect=connector(FakeLive([]))))
    host = {'host': 'gharsaathi.example.run.app'}
    with client.websocket_connect('/api/live', headers={**host, 'origin': 'https://gharsaathi.example.run.app'}) as ws:
        ws.send_json({'language': 'English', 'area': 'Indiranagar'})
        assert ws.receive_json()['type'] == 'ready'
    with pytest.raises(Exception):
        with client.websocket_connect('/api/live', headers={**host, 'origin': 'https://gharsaathi.example.run.app.evil.example'}) as ws:
            ws.receive_json()


def test_an_hourly_call_budget_protects_the_gemini_bill(monkeypatch):
    monkeypatch.setenv('GHARSAATHI_CALLS_PER_HOUR', '1')
    desk = Desk(':memory:')
    client = TestClient(create_app(desk, connect=connector(FakeLive([]))))
    for expected in ('ready', 'error'):
        with client.websocket_connect('/api/live', headers=ORIGIN) as ws:
            ws.send_json({'language': 'English', 'area': 'Indiranagar'})
            event = ws.receive_json()
            assert event['type'] == expected
            ws.send_json({'type': 'stop'})
    assert 'call limit' in event['message']


def test_the_live_config_offers_blocking_tools_and_indian_language_transcription():
    config = live_module.live_config('Koramangala')
    declarations = config['tools'][0]['function_declarations']
    assert {item['behavior'] for item in declarations} == {'BLOCKING'}
    assert 'Koramangala' in config['system_instruction']
    assert config['input_audio_transcription']['language_codes'] == ['en-IN', 'hi-IN', 'ta-IN']
    types.LiveConnectConfig(**config)


@pytest.mark.parametrize('version, available', [(None, False), ('1.3.2', False), ('1.4.0', True)])
def test_urbanclap_voice_choice_and_service_search_use_the_callers_helper(version, available, monkeypatch):
    from app import browser_agent

    monkeypatch.setattr(live_module, 'TRANSCRIPT_GRACE_S', 0.01)
    desk = Desk(':memory:')
    query = 'In Gurugram, show me electrician prices. Only look, do not book.'
    summary = 'Show electrician prices in Gurugram.'
    fake = FakeLive([heard(query), calls(('offer_partners', {'kind': 'home'})), WAIT,
                     heard('Use UrbanClap.'), calls(('book_on_website', {'partner': 'urbancompany', 'task': summary})), WAIT, done()])
    execute = AsyncMock()
    monkeypatch.setattr(browser_agent, 'execute', execute)
    hello = {'area': 'Gurugram', 'helper': browser_agent.HANDOFF_PROTOCOL}
    if version is not None:
        hello['helper_version'] = version
    events, _ = run_call(desk, fake, start=hello)
    chooser = next(event['event'] for event in events if event['type'] == 'agent' and event['event']['type'] == 'choose')
    assert {item['key']: item['available'] for item in chooser['partners']} == {'urbancompany': available, 'gharsaathi': True}
    result = fake.responses[-1].response
    if available:
        assert result['started'] and result['site'] == 'Urban Company'
        execute.assert_awaited_once()
        _, site, _, instructions, _, _, area, bridge = execute.await_args.args
        assert site.key == 'urbancompany' and area == 'Gurugram' and bridge
        assert query in instructions and 'Use UrbanClap.' in instructions
        session = desk.session(events[0]['session']['id'])
        assert session['category'] == 'Electrical' and not desk.bookings()
    else:
        assert '1.4.0' in result['error']
        execute.assert_not_awaited()


def test_a_named_urban_company_emergency_uses_the_desk_handoff_before_opening_a_website(monkeypatch):
    from app import browser_agent

    desk = Desk(':memory:')
    monkeypatch.setattr(live_module, 'TRANSCRIPT_GRACE_S', 0.01)
    fake = FakeLive([heard('Get an Urban Company electrician. My socket is sparking.'),
                     calls(('offer_partners', {'kind': 'home'})), WAIT,
                     calls(('book_on_website', {'partner': 'urbancompany', 'task': 'Find an electrician.'})), WAIT, done()])
    events, _ = run_call(desk, fake, start={'helper': browser_agent.HANDOFF_PROTOCOL, 'helper_version': '1.4.0'})
    assert all(item.response['emergency'] for item in fake.responses)
    assert not any(item['type'] == 'agent' for item in events)
    assert desk.session(events[0]['session']['id'])['phase'] == 'escalated' and not desk.bookings()


def test_a_verified_urban_company_receipt_records_the_callers_corrected_service_area(monkeypatch):
    from app import browser_agent

    async def scenario():
        desk = Desk(':memory:')
        session = desk.start_session('English', 'Indiranagar')['id']
        call = live_module.Call(AsyncMock(), desk, FakeLive([]), session, 'English', 'Indiranagar',
                                agents=object(), helper=True, helper_version='1.4.0')
        monkeypatch.setattr(browser_agent, 'execute', AsyncMock())
        call.heard = 'Book an Urban Company plumber in Noida. Actually, make that Gurugram.'
        await call.commit_customer()
        assert (await call.book_on_website('urbancompany', 'Book a plumber in Indiranagar.'))['started']
        await call.web_runner
        assert desk.session(session)['area'] == 'Gurugram' and not desk.bookings()

        page = SimpleNamespace(url='https://www.urbancompany.com/checkout/receipt')
        run = browser_agent.Run(call.agents, call.on_web, call.web_site, 'Book a plumber in Gurugram.', page, call.web)
        run.handed_back = True
        reference = 'UC-123456'
        assert run.reference(reference, 'Estimated charges: ₹199') is None
        verified = run.reference('', f'Booking confirmed\nBooking ID: {reference}')
        assert verified == reference
        await run.finish('', verified)
        [booking] = desk.bookings()
        assert (booking['area'], booking['service'], booking['provider']) == ('Gurugram', 'Plumbing', 'Urban Company')
        assert f'Urban Company ref {reference}' in booking['details']

    asyncio.run(scenario())


def test_urban_company_uses_the_callers_hindi_for_scope_and_ignores_stale_emergencies(monkeypatch):
    from app import browser_agent

    async def scenario():
        desk = Desk(':memory:')
        session = desk.start_session('Hindi', 'Gurugram')['id']
        call = live_module.Call(AsyncMock(), desk, FakeLive([]), session, 'Hindi', 'Gurugram',
                                agents=object(), helper=True, helper_version='1.4.0')
        execute = AsyncMock()
        monkeypatch.setattr(browser_agent, 'execute', execute)
        call.heard = 'There are sparks coming from my socket.'
        await call.commit_customer()
        assert (await call.offer_partners('home'))['emergency']
        request = 'UrbanClap पर सफाई का सिर्फ दाम दिखाओ, बुक मत करना।'
        call.heard = request
        await call.commit_customer()
        assert (await call.book_on_website('urbancompany', 'Book a cleaning service in Gurugram.'))['started']
        await call.web_runner
        task = execute.await_args.args[3]
        assert task.partition('\n\nLive summary:')[0] == request and 'sparks' not in task
        await call.on_web({'type': 'ask', 'kind': 'choice', 'reason': 'Which cleaning option should I show?'})
        reply = 'सिर्फ बाथरूम की सफाई के दाम दिखाओ।'
        call.heard = reply
        await call.commit_customer()
        assert (await call.tell_website('Book a bathroom cleaning.'))['ok']
        assert (await call.web.answers.get())['value'] == reply
        assert 'error' in await call.tell_website('Confirm the booking.')
        call.web.private = True
        call.heard = 'My private address'
        await call.commit_customer()
        assert not call.home_followup

    asyncio.run(scenario())


def test_a_quiet_call_is_kept_open_only_while_the_website_agent_works(monkeypatch):
    from app import live as bridge
    monkeypatch.setattr(bridge, 'KEEPALIVE_S', 0.15)

    async def scenario() -> list[bytes]:
        fake = FakeLive([])
        call = bridge.Call(None, None, fake, 'GS-1', 'Hinglish', 'Indiranagar')  # type: ignore[arg-type]
        keeper = asyncio.create_task(call.keep_alive())
        await asyncio.sleep(0.4)
        assert fake.audio == [], 'no keep-alive without a website run'
        call.web = object()
        await asyncio.sleep(0.5)
        keeper.cancel()
        return fake.audio

    sent = asyncio.run(scenario())
    assert sent and all(chunk == bridge.SILENCE for chunk in sent)
