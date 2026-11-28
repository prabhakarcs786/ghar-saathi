import asyncio
import base64
import contextlib
import json
import re
import socket
import threading
import time
from pathlib import Path
from types import SimpleNamespace

import pytest
import uvicorn
import websockets
from fastapi.testclient import TestClient
from google.genai import errors, types

from app import dineout
from app.browser_agent import HEIGHT, REAL, WIDTH, Agents, Run, Site, Stopped, sites_from_env
from app.desk import Desk
from app.live import Lines
from app.main import create_app

PHONE = '9876543210'


def test_website_vertex_client_is_isolated_from_voice_credentials(monkeypatch, tmp_path):
    from google import genai
    from app.live import gemini_connect
    calls = []
    monkeypatch.setattr(genai, 'Client', lambda **settings: calls.append(settings) or object())
    monkeypatch.setenv('GHARSAATHI_AGENT_PROVIDER', 'vertex')
    monkeypatch.setenv('GHARSAATHI_VERTEX_PROJECT', 'test-project')
    monkeypatch.setenv('GHARSAATHI_VERTEX_LOCATION', 'global')
    agents = Agents({}, [], Lines(1), tmp_path)
    assert agents.client() is agents.client()
    gemini_connect()
    assert calls == [dict(vertexai=True, project='test-project', location='global', http_options={'retry_options': {'attempts': 1}}), {'http_options': {'api_version': 'v1beta'}}]
    monkeypatch.delenv('GHARSAATHI_VERTEX_PROJECT')
    with pytest.raises(ValueError, match='GHARSAATHI_VERTEX_PROJECT'):
        Agents({}, [], Lines(1), tmp_path).client()
    assert len(calls) == 2


@pytest.mark.parametrize(('failure', 'message'), [
    (errors.ClientError(429, {}), 'provider limit'), (errors.ServerError(503, {}), 'overloaded'),
    (TimeoutError(), 'in time'), (ConnectionResetError(), 'interrupted'),
])
def test_model_fallback_keeps_the_same_decision_and_uses_the_working_model(failure, message, tmp_path):
    async def scenario():
        attempts = []
        async def generate(model, contents, config):
            attempts.append((model, len(contents)))
            if model == 'primary':
                raise failure
            return SimpleNamespace(candidates=[SimpleNamespace(content=types.Content(role='model', parts=[types.Part(text='Done.')]))])
        agents = Agents({}, ['primary', 'backup'], Lines(1), tmp_path, SimpleNamespace(aio=SimpleNamespace(models=SimpleNamespace(generate_content=generate))))
        socket = FakeSocket([])
        run = Run(agents, socket.send_json, REAL['uber'], 'search only', None)
        await run.ask_model([types.Part(text='Search')])
        await run.ask_model([types.Part(text='Next')])
        assert attempts == [('primary', 1), ('backup', 1), ('backup', 3)]
        assert len(socket.sent) == 1 and message in socket.sent[0]['text']
    asyncio.run(scenario())


@pytest.mark.parametrize(('code', 'count', 'notices'), [(403, 1, 0), (503, 3, 1)])
def test_model_failure_terminates_without_replaying_actions(code, count, notices, tmp_path):
    async def scenario():
        attempts = []
        async def generate(model, contents, config):
            attempts.append(model)
            raise errors.APIError(code, {})
        agents = Agents({}, ['one', 'two', 'three'], Lines(1), tmp_path, SimpleNamespace(aio=SimpleNamespace(models=SimpleNamespace(generate_content=generate))))
        socket = FakeSocket([])
        run = Run(agents, socket.send_json, REAL['uber'], 'search only', None)
        with pytest.raises(Stopped, match='Nothing more was clicked'):
            await run.ask_model([types.Part(text='Search')])
        assert len(attempts) == count and len(run.history) == 1
        assert [event['type'] for event in socket.sent] == ['status'] * notices
    asyncio.run(scenario())


def otp_from(sms: str) -> str:
    return re.search(r'\b(\d{6})\b', sms).group(1)


def test_the_demo_partner_site_has_its_own_otp_login_and_booking_flow():
    client = TestClient(create_app(desk=Desk(':memory:'), coordinator_key='k'))
    assert client.get('/partner/dineout/', follow_redirects=False).headers['location'].endswith('/partner/dineout/login')
    assert 'valid+10-digit' in client.post('/partner/dineout/login', data={'phone': '12345'}, follow_redirects=False).headers['location']
    assert 'Enter the OTP' in client.post('/partner/dineout/login', data={'phone': PHONE}).text
    code = otp_from(dineout.latest_sms(PHONE))
    assert 'wrong+or+expired' in client.post('/partner/dineout/verify', data={'phone': PHONE, 'otp': '000000' if code != '000000' else '111111'}, follow_redirects=False).headers['location']
    signed_in = client.post('/partner/dineout/verify', data={'phone': PHONE, 'otp': code})
    assert 'Malgudi Mess' in signed_in.text and 'Signed in as +91 98' in signed_in.text
    assert client.post('/partner/dineout/verify', data={'phone': PHONE, 'otp': code}, follow_redirects=False).status_code == 303, 'an OTP works once'
    assert 'Chandni Dhaba' in client.get('/partner/dineout/?city=Delhi+NCR').text
    review = client.post('/partner/dineout/r/malgudi-mess/review', data={'day': 'Tomorrow', 'time': '8:30 PM', 'guests': '4'})
    assert 'Confirm booking' in review.text and 'Tomorrow, 8:30 PM' in review.text
    assert 'Choose a day' in client.post('/partner/dineout/r/malgudi-mess/review', data={'day': 'Someday', 'time': '8:30 PM', 'guests': '4'}).text
    booked = client.post('/partner/dineout/r/malgudi-mess/confirm', data={'day': 'Tomorrow', 'time': '8:30 PM', 'guests': '4'})
    assert re.search(r'SDO-\d+', booked.text)


def test_navigation_stays_on_the_partner_site():
    site = sites_from_env('8010')['dineout']
    assert site.allows('http://127.0.0.1:8010/partner/dineout/r/malgudi-mess')
    assert not site.allows('http://127.0.0.1:8010/api/bookings')
    assert not site.allows('https://www.swiggy.com/')
    assert not site.allows('javascript:alert(1)')
    own = Site('own', 'Own', 'https://www.example.com/dineout', ('example.com',), local=True)
    assert own.allows('https://www.example.com/x') and own.allows('https://example.com/') and not own.allows('https://example.com.evil.io/')


class FakeSocket:
    def __init__(self, answers: list[dict]):
        self.sent: list[dict] = []
        self.answers = answers

    async def send_json(self, event: dict) -> None:
        self.sent.append(event)


PAGE = """<html><body style="margin:0;font:16px sans-serif">
<input id="phone" type="tel" autocomplete="tel" style="position:absolute;left:40px;top:40px;width:200px">
<input id="otp" type="password" autocomplete="one-time-code" style="position:absolute;left:40px;top:100px;width:200px">
<input id="search" type="search" style="position:absolute;left:40px;top:160px;width:200px">
<form onsubmit="document.title='booked';return false"><button id="go" style="position:absolute;left:40px;top:220px">Confirm booking</button></form>
</body></html>"""


async def centre(page, selector: str) -> dict:
    box = await page.locator(selector).bounding_box()
    return {'x': (box['x'] + box['width'] / 2) / WIDTH * 1000, 'y': (box['y'] + box['height'] / 2) / HEIGHT * 1000}


def test_failed_search_does_not_report_typing_or_loop_over_the_same_query():
    async def scenario():
        from playwright.async_api import async_playwright
        async with async_playwright() as playwright:
            browser = await playwright.chromium.launch()
            page = await browser.new_page(viewport={'width': WIDTH, 'height': HEIGHT})
            await page.set_content('<button id="launcher">Search for restaurant and food</button>')
            socket = FakeSocket([])
            run = Run(None, socket.send_json, REAL['swiggy'], 'Find Ram Dhaba', page)
            point = await centre(page, '#launcher')
            await run.answers.put({'kind': 'takeover', 'value': 'I opened the search field'})
            for offset in (0, 3):
                target = {**point, 'x': point['x'] + offset}
                await run.act('click', target.copy())
                await run.act('type', {**target, 'text': 'Ram Dhaba'})
            assert not any(event['type'] == 'step' and event['action'] == 'type' for event in socket.sent)
            assert any(event['type'] == 'status' and 'not entered' in event['text'] for event in socket.sent)
            assert [event['kind'] for event in socket.sent if event['type'] == 'ask'] == ['takeover']
            socket.sent.clear()
            await run.answers.put({'kind': 'takeover', 'value': 'Stop here'})
            for offset in (0, 2, -2):
                await run.act('click', {**point, 'x': point['x'] + offset})
            assert [event['action'] for event in socket.sent if event['type'] == 'step'] == ['click', 'click']
            assert [event['kind'] for event in socket.sent if event['type'] == 'ask'] == ['takeover']
            await browser.close()
    asyncio.run(scenario())


def test_extension_moves_from_the_search_launcher_to_an_actual_result(tmp_path):
    from playwright.async_api import async_playwright
    from app.helper import Bridge

    fixture = '''<button style="position:absolute;left:600px;top:15px;width:200px;height:40px" onclick="searchBox.hidden=!searchBox.hidden">Search for restaurant and food</button>
    <input id="searchBox" style="position:absolute;left:200px;top:100px" placeholder="Search restaurants" hidden oninput="document.querySelector('output').textContent=this.value==='Ram Dhaba'?'Ram Dhaba, Gurugram':''"><output></output>'''
    async def scenario():
        extension = Path(__file__).resolve().parents[2] / 'extension'
        async with async_playwright() as playwright:
            context = await playwright.chromium.launch_persistent_context(tmp_path, channel='chromium', headless=True,
                args=[f'--load-extension={extension}', f'--disable-extensions-except={extension}', '--host-resolver-rules=MAP *.swiggy.com ~NOTFOUND'])
            try:
                await context.route('http://127.0.0.1:5173/**', lambda route: route.fulfill(content_type='text/html', body='<title>Fixture Studio</title>'))
                studio = context.pages[0]
                await studio.goto('http://127.0.0.1:5173/')
                worker = context.service_workers[0] if context.service_workers else await context.wait_for_event('serviceworker')
                helper_id = worker.url.split('/')[2]

                async def relay(message):
                    reply = await studio.evaluate('''([message, helperId]) => new Promise(resolve => {
                      const receive = e => { if (e.data?.source === 'gharsaathi-tab-helper' && e.data.type === 'result' && e.data.id === message.id) {
                        window.removeEventListener('message', receive); resolve(e.data) } };
                      window.addEventListener('message', receive); window.postMessage({...message, type:'command', source:'gharsaathi-tab-studio', helperId}, location.origin)
                    })''', [message, helper_id])
                    bridge.handle(reply)

                bridge = Bridge(relay)
                async with asyncio.timeout(35), bridge.page(REAL['swiggy'], 'Gurugram') as remote:
                    partner = next(page for page in context.pages if page != studio)
                    await partner.route('https://www.swiggy.com/dineout', lambda route: route.fulfill(content_type='text/html', body=fixture))
                    await partner.goto('https://www.swiggy.com/dineout')
                    assert await partner.get_by_text('Search for restaurant and food').is_visible()
                    socket = FakeSocket([])
                    run = Run(None, socket.send_json, REAL['swiggy'], 'Find Ram Dhaba', remote)
                    point = {'x': 630, 'y': 45}
                    assert await run.act('click', point.copy()) == {}
                    assert await run.act('type', {**point, 'text': 'Ram Dhaba'}) == {}
                    assert await partner.locator('output').inner_text() == 'Ram Dhaba, Gurugram'
                    assert [ev['action'] for ev in socket.sent if ev['type'] == 'step'] == ['click', 'type']
                    assert 'already' in (await run.act('type', {**point, 'text': 'Ram Dhaba'}))['error']
                    await run.answers.put({'kind': 'takeover', 'value': 'Stop here'})
                    await partner.locator('#searchBox').fill('')
                    await run.act('type', {**point, 'text': 'Ram Dhaba'})
                    assert await partner.locator('#searchBox').input_value() == ''
                    assert any(ev['type'] == 'ask' and ev['kind'] == 'takeover' for ev in socket.sent)

                    await partner.set_content('<button>Search</button><input placeholder="Search by mobile number"><input placeholder="Search location">')
                    assert not await remote.focus_search()
                    await partner.set_content('<input placeholder="Search restaurants"><input placeholder="Search restaurants">')
                    assert not await remote.focus_search()
            finally:
                await context.close()
    asyncio.run(scenario())


def test_guard_rails_block_credentials_and_unapproved_final_clicks_in_a_real_browser():
    async def scenario() -> None:
        from playwright.async_api import async_playwright
        async with async_playwright() as p:
            browser = await p.chromium.launch()
            page = await browser.new_page(viewport={'width': WIDTH, 'height': HEIGHT})
            await page.set_content(PAGE)
            ws = FakeSocket([])
            run = Run(None, ws.send_json, Site('t', 'Test', 'about:blank', ('example.com',)), 'test', page)  # type: ignore[arg-type]
            blocked = await run.act('type', {**await centre(page, '#otp'), 'text': '123456'})
            assert 'sign-in field' in blocked['error'] and await page.input_value('#otp') == ''
            assert 'sign-in field' in (await run.act('type', {**await centre(page, '#phone'), 'text': PHONE}))['error']
            assert await run.act('type', {**await centre(page, '#search'), 'text': 'Malgudi'}) == {}
            assert await page.input_value('#search') == 'Malgudi'
            assert 'ready_to_confirm' in (await run.act('click', await centre(page, '#go')))['error']
            assert await page.title() != 'booked'
            assert 'Only Test' in (await run.act('navigate', {'url': 'https://evil.example.org/'}))['error']

            await run.answers.put({'type': 'answer', 'kind': 'phone', 'value': '+91 98765 43210'})
            await run.act('click', await centre(page, '#phone'))
            told = await run.act('ask_user', {'kind': 'phone', 'reason': 'Sign in'})
            assert await page.input_value('#phone') == PHONE and PHONE not in json.dumps(told)
            shown = await run.snapshot()
            await page.fill('#phone', '1234500000')
            assert await run.snapshot() == shown, 'screenshots for Gemini hide the typed number'
            await page.fill('#phone', PHONE)

            await run.answers.put({'type': 'answer', 'kind': 'confirm', 'value': 'yes'})
            await run.act('ready_to_confirm', {'summary': 'Malgudi Mess, 4 people'})
            assert await run.act('click', await centre(page, '#go')) == {}
            assert await page.title() == 'booked'
            assert 'ready_to_confirm' in (await run.act('click', await centre(page, '#go')))['error'], 'one approval allows one final click'
            await run.answers.put({'type': 'answer', 'kind': 'confirm', 'value': 'no'})
            with pytest.raises(Stopped, match='nothing was booked'):
                await run.act('ready_to_confirm', {'summary': 'Again'})

            await page.set_content(PAGE)
            safety = {'decision': 'require_confirmation', 'explanation': 'Final booking'}
            await run.answers.put({'type': 'answer', 'kind': 'check', 'value': 'yes'})
            refused = await run.act('click', {**await centre(page, '#go'), 'intent': 'Confirm', 'safety_decision': safety})
            assert 'ready_to_confirm' in refused['error'] and await page.title() != 'booked', "approving Gemini's safety check never unlocks the booking"
            assert [e for e in ws.sent if e['type'] == 'ask'][-1]['kind'] == 'check'
            await run.answers.put({'type': 'answer', 'kind': 'confirm', 'value': 'yes'})
            await run.act('ready_to_confirm', {'summary': 'Malgudi Mess, 4 people'})
            asked = len([e for e in ws.sent if e['type'] == 'ask'])
            assert await run.act('click', {**await centre(page, '#go'), 'intent': 'Confirm', 'safety_decision': safety}) == {'safety_acknowledgement': True}
            assert await page.title() == 'booked' and len([e for e in ws.sent if e['type'] == 'ask']) == asked, 'no second prompt right after the approval'
            await browser.close()

    asyncio.run(scenario())


# ---------- the whole loop: a scripted stand-in for Gemini drives the real demo site ----------

def step_call(name: str, call_id: str, **args) -> types.Part:
    return types.Part(function_call=types.FunctionCall(id=call_id, name=name, args=args))


def said(text: str) -> list:
    return [types.Part(text=text)]


class ScriptedGemini:
    """Plays the model's part: picks each action by locating elements on the agent's live page."""

    def __init__(self, agents: 'Capturing'):
        self.agents, self.inputs, self.turn = agents, [], 0
        self.aio = SimpleNamespace(models=SimpleNamespace(generate_content=self.generate))
        self.script = []

    async def generate(self, model: str, contents: list, config) -> SimpleNamespace:
        self.inputs.append(contents[-1].model_dump(mode='json', exclude_none=True))
        page, self.turn = self.agents.current, self.turn + 1
        parts = await self.script.pop(0)(page)
        return SimpleNamespace(candidates=[SimpleNamespace(content=types.Content(role='model', parts=parts))])


async def click(page, selector: str, call_id: str) -> SimpleNamespace:
    return step_call('click', call_id, intent=f'Click {selector}', **await centre(page, selector))


def first_run_script():
    async def done(page):
        booking = await page.locator('dd').first.inner_text()
        return said(f'Your table is booked, ID {booking}.')
    return [
        lambda page: one(click(page, '#phone', 'a')),
        lambda page: one(asyncio.sleep(0, step_call('ask_user', 'b', kind='phone', reason='Sign in'))),
        lambda page: one(click(page, 'button:has-text("Send OTP")', 'c')),
        lambda page: one(click(page, '#otp', 'd')),
        lambda page: one(asyncio.sleep(0, step_call('ask_user', 'e', kind='otp', reason='Verify'))),
        lambda page: one(click(page, 'button:has-text("Verify and sign in")', 'f')),
        lambda page: one(click(page, '.venue:has-text("Malgudi Mess") >> text=Book a table', 'g')),
        lambda page: many(click(page, 'label:has(input[name="time"][value="8:30 PM"])', 'h'), click(page, 'label:has(input[name="guests"][value="4"])', 'i')),
        lambda page: one(click(page, 'button:has-text("Continue")', 'j')),
        lambda page: one(click(page, 'button:has-text("Confirm booking")', 'k')),
        lambda page: one(asyncio.sleep(0, step_call('ready_to_confirm', 'l', summary='Malgudi Mess, Today 8:30 PM, 4 guests, free booking'))),
        lambda page: one(click(page, 'button:has-text("Confirm booking")', 'm')),
        done,
    ]


async def one(awaitable) -> list:
    return [await awaitable]


async def many(*awaitables) -> list:
    return [await item for item in awaitables]


class Capturing(Agents):
    current = None

    @contextlib.asynccontextmanager
    async def page(self, site, device, area=''):
        async with super().page(site, device, area) as page:
            self.current = page
            yield page


@pytest.fixture
def live_server(tmp_path: Path, monkeypatch):
    monkeypatch.delenv('GHARSAATHI_SELF_URL', raising=False)
    with socket.socket() as probe:
        probe.bind(('127.0.0.1', 0))
        port = probe.getsockname()[1]
    agents = Capturing(sites_from_env(str(port)), ['scripted'], Lines(2, 30), tmp_path)
    gemini = ScriptedGemini(agents)
    agents._client = gemini
    server = uvicorn.Server(uvicorn.Config(create_app(desk=Desk(':memory:'), coordinator_key='k', agents=agents), host='127.0.0.1', port=port, log_level='warning'))
    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()
    while not server.started:
        time.sleep(0.05)
    yield port, agents, gemini
    server.should_exit = True
    thread.join(10)


async def converse(port: int, device: str, task: str) -> list[dict]:
    events = []
    origin = f'http://127.0.0.1:{port}'
    async with websockets.connect(f'ws://127.0.0.1:{port}/api/agent', additional_headers={'Origin': origin}, max_size=None) as ws:
        await ws.send(json.dumps({'task': task, 'device': device, 'site': 'dineout'}))
        async for message in ws:
            event = json.loads(message)
            events.append(event)
            if event['type'] == 'ask':
                value = {'phone': PHONE, 'otp': otp_from(event.get('sms', '')) if event['kind'] == 'otp' else '', 'confirm': 'yes'}.get(event['kind'], 'continue')
                await ws.send(json.dumps({'type': 'answer', 'kind': event['kind'], 'value': value}))
            if event['type'] in ('done', 'error'):
                break
    return events


def test_the_agent_signs_in_with_the_customers_own_otp_books_after_approval_and_reuses_the_sign_in(live_server):
    port, agents, gemini = live_server
    device = 'device-0123456789abcdef'
    gemini.script = first_run_script()
    events = asyncio.run(converse(port, device, 'Book a table for 4 at Malgudi Mess tonight around 8:30'))
    kinds = [e['type'] for e in events]
    assert events[0]['type'] == 'opening' and events[0]['real'] is False
    assert {k: v for k, v in events[1].items() if k in ('type', 'site', 'saved_login')} == {'type': 'started', 'site': 'Saathi Dineout (demo)', 'saved_login': False}
    asks = [e for e in events if e['type'] == 'ask']
    assert [a['kind'] for a in asks] == ['phone', 'otp', 'confirm'], [{k: v for k, v in e.items() if k != 'image'} for e in events[-6:]]
    assert 'is your OTP' in asks[1]['sms'] and 'Malgudi Mess' in asks[2]['summary']
    assert any(e['type'] == 'blocked' and 'Confirm booking' in e['text'] for e in events), 'the first Confirm click, before approval, is refused'
    assert 'frame' in kinds and events[-1]['type'] == 'done' and re.search(r'SDO-\d+', events[-1]['summary'])
    sent_to_model = json.dumps(gemini.inputs)
    otp = otp_from(asks[1]['sms'])
    assert PHONE not in sent_to_model and otp not in sent_to_model, 'the phone number and OTP never reach the model as text'

    async def signed_in(page):
        assert '/login' not in page.url
        return said('Already signed in.')
    gemini.script = [signed_in]
    again = asyncio.run(converse(port, device, 'Show restaurants'))
    assert again[1]['saved_login'] is True and not any(e['type'] == 'ask' for e in again)
    with TestClient(create_app(desk=Desk(':memory:'), coordinator_key='k', agents=agents)) as client:
        assert next(s for s in client.get(f'/api/agent/sites?device={device}').json() if s['key'] == 'dineout')['saved_login'] is True
        client.post('/api/agent/forget', json={'device': device, 'site': 'dineout'})
        assert next(s for s in client.get(f'/api/agent/sites?device={device}').json() if s['key'] == 'dineout')['saved_login'] is False


def test_real_partners_are_listed_but_open_only_where_enabled_and_their_final_buttons_are_guarded(tmp_path: Path, monkeypatch):
    monkeypatch.delenv('GHARSAATHI_AGENT_REAL_SITES', raising=False)
    cloud = Agents(sites_from_env('8010'), ['m'], Lines(1, 1), tmp_path)
    listed = {item['key']: item for item in cloud.catalogue()}
    assert set(listed) == {'dineout', 'zomato', 'swiggy', 'uber', 'ola', 'redbus'}
    assert listed['dineout']['available'] and not listed['zomato']['available'] and listed['uber']['kind'] == 'cab' and listed['redbus']['host'] == 'redbus.in'
    monkeypatch.setenv('GHARSAATHI_AGENT_REAL_SITES', '1')
    own = Agents(sites_from_env('8010'), ['m'], Lines(1, 1), tmp_path)
    assert all(item['available'] for item in own.catalogue()) and own.sites['uber'].local and own.sites['uber'].real
    assert REAL['zomato'].start_for('Connaught Place') == 'https://www.zomato.com/ncr/restaurants'
    assert REAL['zomato'].start_for('Indiranagar') == 'https://www.zomato.com/bangalore/restaurants'
    assert REAL['uber'].allows('https://auth.uber.com/login') and not REAL['uber'].allows('https://accounts.google.com/')
    final = re.compile(REAL['uber'].final, re.I)
    assert final.search('Request UberGo') and final.search('Proceed to pay') and final.search('Book seats') and not final.search('Where to?')
    run = Run(None, None, REAL['redbus'], 't', SimpleNamespace())  # type: ignore[arg-type]
    assert run.reference('Your ticket number is TT8K2391.', '') == 'TT8K2391'
    assert run.reference('Booked, see the app.', 'APP10 code') is None, 'a real booking ID comes only from the confirmation the model read'


# ---------- voice: Saathi starts the browser agent from a Gemini Live call ----------

def test_saathi_books_a_table_on_the_website_from_a_voice_call_only_after_the_customers_spoken_yes(tmp_path: Path, monkeypatch):
    from app.desk import Desk
    from test_live import CUSTOMER, WAIT, FakeLive, calls, connector, heard

    class Notes(FakeLive):
        """Also waits until a website update containing some text has been sent to the model."""
        async def receive(self):
            while self.script:
                step = self.script[0]
                if isinstance(step, tuple) and step[0] == 'note':
                    while not any(step[1] in note for note in self.notes):
                        await asyncio.sleep(0.05)
                    # Website notes also wake the customer event; only the customer's own words should.
                    self.customer.clear()
                    self.script.pop(0)
                    continue
                async for message in self._one():
                    yield message
            await asyncio.Event().wait()

        async def _one(self):
            step = self.script.pop(0)
            if step == WAIT:
                await self.answered.wait()
                self.answered.clear()
            elif step == CUSTOMER:
                await self.customer.wait()
                self.customer.clear()
            elif message := step(self):
                yield message

    fake = Notes([
        heard('Malgudi Mess mein aaj raat 8:30 baje 4 logon ka table book karo'),
        calls(('offer_partners', {'kind': 'table'})), WAIT,
        calls(('book_on_website', {'partner': 'zomato', 'task': 'Book a table at Malgudi Mess for 4 people today at 8:30 PM'})), WAIT,
        calls(('book_on_website', {'partner': 'dineout', 'task': 'Book a table at Malgudi Mess for 4 people today at 8:30 PM'})), WAIT,
        ('note', 'waiting for approval'),
        calls(('answer_website', {'approve': True})), WAIT,
        CUSTOMER,
        calls(('answer_website', {'approve': True})), WAIT,
        ('note', 'booked on'),
    ])
    monkeypatch.delenv('GHARSAATHI_SELF_URL', raising=False)
    monkeypatch.setenv('GHARSAATHI_AGENT_REAL_SITES', '1')
    with socket.socket() as probe:
        probe.bind(('127.0.0.1', 0))
        port = probe.getsockname()[1]
    agents = Capturing(sites_from_env(str(port)), ['scripted'], Lines(2, 30), tmp_path)
    gemini = ScriptedGemini(agents)
    agents._client = gemini
    script = first_run_script()
    script[10] = lambda page: one(asyncio.sleep(0, step_call('ready_to_confirm', 'l', summary='Malgudi Mess, Today 8:30 PM, 4 guests, free booking', venue='Malgudi Mess', when='Today, 8:30 PM', guests=4)))
    gemini.script = script
    desk = Desk(':memory:')
    server = uvicorn.Server(uvicorn.Config(create_app(desk=desk, coordinator_key='k', connect=connector(fake), agents=agents), host='127.0.0.1', port=port, log_level='warning'))
    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()
    while not server.started:
        time.sleep(0.05)

    async def call() -> list[dict]:
        events = []
        async with websockets.connect(f'ws://127.0.0.1:{port}/api/live', additional_headers={'Origin': f'http://127.0.0.1:{port}'}, max_size=None) as ws:
            await ws.send(json.dumps({'language': 'Hinglish', 'area': 'Indiranagar', 'device': 'device-voice-0123456789', 'helper': True}))
            async for message in ws:
                if isinstance(message, bytes):
                    continue
                event = json.loads(message)
                events.append(event)
                inner = event.get('event', {})
                if event['type'] == 'agent' and inner.get('type') == 'ask' and inner['kind'] in ('phone', 'otp'):
                    value = PHONE if inner['kind'] == 'phone' else otp_from(inner['sms'])
                    await ws.send(json.dumps({'type': 'agent_answer', 'kind': inner['kind'], 'value': value}))
                if event['type'] == 'tool' and event['name'] == 'answer_website' and 'error' in event['result']:
                    await ws.send(json.dumps({'type': 'text', 'text': 'Haan, book kar do'}))
                if event['type'] == 'agent' and inner.get('type') in ('done', 'error'):
                    await asyncio.sleep(0.5)
                    break
            await ws.send(json.dumps({'type': 'stop'}))
        return events

    try:
        events = asyncio.run(asyncio.wait_for(call(), 120))
    finally:
        server.should_exit = True
        thread.join(10)
    tools = [(e['name'], e['result']) for e in events if e['type'] == 'tool']
    offered = {item['key']: item for item in tools[0][1]['partners']}
    assert tools[0][0] == 'offer_partners' and 'helper' in offered['zomato']['name'] and offered['dineout']['name'] == 'Saathi Dineout (demo)'
    choose = next(e['event'] for e in events if e['type'] == 'agent' and e['event']['type'] == 'choose')
    assert choose['kind'] == 'table' and {p['key'] for p in choose['partners']} == {'dineout', 'zomato', 'swiggy'}
    assert 'needs the GharSaathi helper' in tools[1][1]['error'], 'a real partner the server cannot open is refused, so Saathi offers another'
    tools = tools[2:]
    assert tools[0][0] == 'book_on_website' and tools[0][1]['started'] is True
    assert 'not clearly said yes' in tools[1][1]['error'], 'approval before the customer said yes is refused'
    assert tools[2][1]['ok'] is True
    inner = [e['event'] for e in events if e['type'] == 'agent']
    assert [e['kind'] for e in inner if e['type'] == 'ask'] == ['phone', 'otp', 'confirm']
    assert any(e['type'] == 'frame' for e in inner) and inner[-1]['type'] == 'done' and re.fullmatch(r'SDO-\d+', inner[-1]['reference'])
    assert any('type it in the box on screen' in note for note in fake.notes)
    assert not any(PHONE in note or otp_from(inner[[e.get('kind') for e in inner].index('otp')]['sms']) in note for note in fake.notes), 'number and OTP never reach Gemini Live'
    [booking] = desk.bookings()
    assert (booking['service'], booking['provider'], booking['slot'], booking['status']) == ('Restaurant table', 'Malgudi Mess', 'Today, 8:30 PM', 'Booked')
    assert inner[-1]['reference'] in booking['details'] and 'Table for 4' in booking['details']
    assert inner[-1]['reference'] in booking['notices'][0]['text']


# ---------- the GharSaathi helper: the same loop in the customer's own Chrome, over the Studio page ----------

class FakeHelper:
    """Plays the Chrome extension: carries out only the helper's fixed operations, on a real page."""

    OPS = {'open', 'navigate', 'back', 'forward', 'settle', 'release', 'shot', 'click', 'move', 'wheel', 'type', 'key', 'probe', 'text', 'focused', 'count', 'fill'}

    def __init__(self, page):
        self.page, self.ops, self.filled = page, [], []

    async def answer(self, command: dict) -> dict:
        from app.browser_agent import FIELDS, FOCUSED, PROBE
        op, args, page = command['op'], command['args'], self.page
        assert op in self.OPS, op
        self.ops.append(op)
        result: dict = {}
        if op in ('open', 'navigate'):
            await page.goto(args['url'])
        elif op == 'shot':
            result['data'] = base64.b64encode(await page.screenshot(type=args['format'])).decode()
        elif op == 'click':
            await page.mouse.click(args['x'], args['y'], button=args['button'], click_count=args['count'])
        elif op == 'move':
            await page.mouse.move(args['x'], args['y'])
        elif op == 'wheel':
            await page.mouse.wheel(args['dx'], args['dy'])
        elif op == 'type':
            await page.keyboard.type(args['text'])
        elif op == 'key':
            await page.keyboard.press(args['combo'])
        elif op == 'probe':
            result['info'] = await page.evaluate(PROBE, [args['x'], args['y'], args['final']])
        elif op == 'text':
            result['text'] = await page.evaluate('() => document.body.innerText')
        elif op == 'focused':
            result['focused'] = await page.evaluate(FOCUSED)
        elif op == 'count':
            result['count'] = await page.locator(FIELDS[args['kind']]).count()
        elif op == 'fill':
            self.filled.append(args['kind'])
            await page.locator(FIELDS[args['kind']]).first.fill(args['value'])
        return {'type': 'browser_result', 'id': command['id'], 'ok': True, 'result': {**result, 'url': page.url}}


def test_a_real_partner_runs_in_the_customers_chrome_through_the_helper_with_only_its_fixed_steps(live_server):
    from app import dineout as demo
    from app.browser_agent import Control, execute
    from app.helper import Bridge
    port, agents, gemini = live_server
    gemini.script = first_run_script()
    base = f'http://127.0.0.1:{port}'
    partner = Site('partner', 'Partner (real)', f'{base}{demo.PREFIX}/', (f'127.0.0.1:{port}',), demo.PREFIX, real=True)

    async def scenario() -> tuple[list[dict], FakeHelper]:
        from playwright.async_api import async_playwright
        async with async_playwright() as p:
            browser = await p.chromium.launch()
            page = await browser.new_page(viewport={'width': WIDTH, 'height': HEIGHT})
            helper, events, control = FakeHelper(page), [], Control()
            agents.current = page
            bridge: Bridge

            async def to_page(message: dict) -> None:
                assert message['type'] == 'browser'
                reply = await helper.answer(message)
                asyncio.get_running_loop().call_soon(bridge.handle, reply)
            bridge = Bridge(to_page)

            async def emit(event: dict) -> None:
                events.append(event)
                if event['type'] == 'ask':
                    # A real partner's OTP arrives on the customer's phone, not on screen.
                    value = PHONE if event['kind'] == 'phone' else otp_from(demo.latest_sms(PHONE)) if event['kind'] == 'otp' else 'yes'
                    assert 'sms' not in event
                    await control.answers.put({'type': 'answer', 'kind': event['kind'], 'value': value})
            await execute(agents, partner, 'device-helper-0123456789', 'Book a table for 4 at Malgudi Mess tonight around 8:30', emit, control, 'Indiranagar', bridge)
            await browser.close()
            return events, helper

    events, helper = asyncio.run(scenario())
    assert events[0]['type'] == 'opening' and events[0]['helper'] is True and events[1]['helper'] is True
    assert events[-1]['type'] == 'done' and re.search(r'SDO-\d+', events[-1]['summary']), [e for e in events if e['type'] != 'frame'][-3:]
    assert helper.ops[0] == 'open' and helper.ops[-1] == 'release' and {'probe', 'shot', 'click'} <= set(helper.ops)
    assert helper.filled == ['phone', 'otp'] or 'fill' not in helper.ops, 'sign-in values go only into the sign-in fields'
    assert any(e['type'] == 'blocked' and 'Confirm booking' in e['text'] for e in events), 'the final click still waits for approval in the customer\u2019s Chrome'


# ---------- voice steers the website agent: its questions are asked on the call, the customer's words reach it ----------

def test_the_customer_answers_the_agents_choices_and_steers_it_by_voice_mid_task():
    from app.browser_agent import Control
    from app.live import Call
    from test_live import FakeLive

    async def scenario() -> None:
        from playwright.async_api import async_playwright
        desk, fake, ws = Desk(':memory:'), FakeLive([]), FakeSocket([])
        session = desk.start_session('Hinglish', 'Indiranagar')
        call = Call(ws, desk, fake, session['id'], 'Hinglish', 'Indiranagar', agents=object())
        call.web, call.web_site, call.web_session = Control(), REAL['redbus'], session['id']

        await call.on_web({'type': 'ask', 'kind': 'choice', 'reason': 'Which bus: 9 PM Volvo for ₹899 or 10 PM sleeper for ₹1,200?'})
        assert call.web_question and 'Website question for the customer: Which bus' in fake.notes[-1]
        assert (await call.tell_website('The 9 PM Volvo'))['ok'] and call.web.answers.get_nowait()['value'] == 'The 9 PM Volvo'
        await call.tell_website('Window seat please')
        assert call.web.instructions == ['Window seat please'] and not call.web_question
        await call.on_web({'type': 'step', 'action': 'click', 'intent': 'Click Search buses'})
        await call.on_web({'type': 'step', 'action': 'click', 'intent': 'Open the 9 PM Volvo'})
        assert len([n for n in fake.notes if 'progress only' in n]) == 1, 'narration is throttled'
        assert 'error' in await Call(ws, desk, fake, session['id'], 'Hinglish', 'Indiranagar').tell_website('hi'), 'nothing to steer without a website task'

        async with async_playwright() as p:
            browser = await p.chromium.launch()
            page = await browser.new_page(viewport={'width': WIDTH, 'height': HEIGHT})
            await page.set_content(PAGE)
            control, sent, requests = Control(), [], []

            async def generate(model: str, contents: list, config) -> SimpleNamespace:
                requests.append(contents[-1])
                if len(requests) == 1:
                    control.instructions.append('Pick the cheapest one')
                    parts = [step_call('ask_user', 'a', kind='choice', reason='9 PM or 10 PM?')]
                else:
                    parts = said('Done.')
                return SimpleNamespace(candidates=[SimpleNamespace(content=types.Content(role='model', parts=parts))])
            agents = SimpleNamespace(models=['m'], client=lambda: SimpleNamespace(aio=SimpleNamespace(models=SimpleNamespace(generate_content=generate))))

            async def emit(event: dict) -> None:
                sent.append(event)
                if event['type'] == 'ask':
                    await control.answers.put({'type': 'answer', 'kind': 'choice', 'value': '9 PM'})
            await Run(agents, emit, REAL['redbus'], 'Book a bus', page, control).run()  # type: ignore[arg-type]
            await browser.close()
        response = requests[1].parts[0].function_response.response
        assert response['result'] == 'The customer says: 9 PM' and response['customer_says'] == 'Pick the cheapest one'
        assert [e['kind'] for e in sent if e['type'] == 'ask'] == ['choice'] and any(e.get('text') == 'You said: Pick the cheapest one' for e in sent)

    asyncio.run(scenario())
