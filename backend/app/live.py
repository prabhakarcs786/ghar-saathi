"""Gemini Live bridge: browser audio <-> Gemini Live, with every tool call executed on the booking desk."""
import asyncio
import contextlib
import json
import logging
import os
import re
import secrets
import time
from collections.abc import Callable
from contextlib import AbstractAsyncContextManager
from typing import Any
from urllib.parse import urlsplit

from fastapi import WebSocket, WebSocketDisconnect
from google.genai import types

from . import partners, rules
from .desk import Desk, NotFound, Refused
from .tools import DECLARATIONS, dispatch

log = logging.getLogger('gharsaathi.live')
Connect = Callable[[dict[str, Any]], AbstractAsyncContextManager[Any]]

MAX_CALL_SECONDS = 14 * 60
MAX_AUDIO_CHUNK = 32_000
MAX_TEXT = 500
NOISY_FLOOR = 0.25
TRANSCRIPT_GRACE_S = 2.0
REQUEST_TURNS = 8
APPROVAL_POLL_S = 1.5
# Gemini Live closes a quiet session; while the website agent works, a short silence keeps it open.
KEEPALIVE_S = 15.0
SILENCE = bytes(3200)
# Saathi says what the website agent is doing at most this often.
NARRATE_S = 20.0
CLOSED = ('confirmed', *rules.TERMINAL)
# Raised when sending to a browser that has already hung up.
GONE = (RuntimeError, WebSocketDisconnect)

SYSTEM = f"""You are Saathi, the voice booking agent of GharSaathi in Bengaluru and Delhi NCR.
Customers call to book home services (plumbing, electrical, AC service, cleaning), a restaurant table, or travel (cab, train, bus, flight).
They speak English, Hindi, Hinglish, Tamil or Tanglish and may switch mid-sentence.
Reply in the language and style the customer is using. Keep every reply to one or two short spoken sentences.

For a GharSaathi desk booking, use the tools in this order: classify_issue, check_duplicate, find_providers, get_quote, propose_booking, confirm_booking.
- Restaurant tables need the party size. Cabs need the pickup and drop place, both in the caller's city (the places are listed below).
  Trains, buses and flights need the from and destination city ({', '.join(partners.CITIES)}) and the number of passengers.
  If classify_issue asks for missing details, ask the customer for them, then call classify_issue again with everything.
- If the customer corrects themselves ("6 baje... nahi nahi, 5 baje"), use the latest value.
- Offer only the slots returned by get_quote. If the customer gave no time, suggest the earliest sensible one.
- After propose_booking, read back its readback in the customer's language, then ask for a clear yes.
- Call confirm_booking with the token only after the customer clearly agrees. Never say a booking is confirmed unless confirm_booking returned a booking_id.
- Partners marked (demo) are demonstration partners: never mention PNRs, seat numbers or payments, and say the confirmation comes on WhatsApp.
- If a tool returns an error, briefly explain it in plain words and follow its guidance. Never invent partners, prices, routes or times.
- If a tool says a coordinator or manager must approve, tell the customer and wait. You will receive a coordinator update.
- Emergencies (gas, sparks, fire, flooding): give the safety advice first and never book a visit.
- If the customer asks for a person, or the request is unusual or unsafe, call escalate_to_human.
- If the customer wants to cancel, call cancel_booking. To change the time of a draft or booking, call propose_booking with the new slot.

Home services, restaurant tables, cabs and buses can also be explored or booked on a partner's website in the customer's Chrome.
- Urban Company (also called UrbanClap or Urban Clap) is the home-service website. For example, "Show electrician prices on UrbanClap in Gurugram" starts a read-only website task. Keep the requested city and service, and preserve any limit such as "only show options".
- For a plain description of a problem ("my geyser is leaking") or an explicit GharSaathi desk request, continue with the existing desk workflow. For an explicit request to book or find a professional ("book me a plumber", "schedule a cleaner", "electrician bula do"), or a request for a real provider or website, call offer_partners with kind home and ask which provider to use if none was named. If the helper is unavailable, explain the choice between updating it for Urban Company and continuing with the GharSaathi demo desk. For immediate danger, use classify_issue with emergency true and give the safety advice before any partner search.
- When the customer names a supported partner (Urban Company, District, Zomato, Swiggy Dineout, Uber, Ola, redBus or Saathi Dineout), use it without asking which app again.
    Otherwise call offer_partners with the kind, offer the available choices and wait for their answer. A tap counts as their answer.
- If they choose "GharSaathi partners" for a home service, cab or bus, use the usual desk tools from classify_issue onwards.
- To explore services or prices, start book_on_website with the service and city or locality (use the caller's selected area by default). Let the customer enter their exact address, phone, sign-in and payment details on the partner tab during takeover. Never ask for an exact home address aloud. Only collect a day or time when the requested action requires it.
- For a restaurant or travel booking, get the details (restaurant or area, or pickup and drop, or route; day; time; number of people),
  then call book_on_website once with the partner key and one complete English task,
    for example "Book a table at Malgudi Mess in Indiranagar for 4 people tomorrow at 8:00 PM". Ask only for missing details. Do not use classify_issue for restaurant tables.
- If book_on_website returns an error, explain it briefly and offer another partner from the list.
- Then say in one short sentence that you are opening the partner's website on their screen. You will receive messages starting with "Website update".
- For private steps on a real website, direct the customer to the partner tab, then wait until they return control in Studio. For demo sign-in, ask them to use the box on screen. Never ask for credentials aloud.
- When an update says the booking is waiting for approval, read the summary in the customer's language and ask for a clear yes.
  For a real partner (not marked demo) also say it books on their own account. Then call answer_website with approve true only if they clearly agreed, otherwise approve false.
- If payment is needed on a real partner, the customer pays in the browser window themselves; you never handle card or UPI details.
- Never say it is booked until an update says it was booked with a reference.
- While the website agent works, whenever the customer gives a new instruction or preference ("take the 9 PM one", "cheapest AC bus", "go back"),
  or answers a "Website question", call tell_website with it in English. Do not call answer_website for these.
- "Website update (progress only)" messages need just a few spoken words about what you are doing; never ask a question for them.
"""
WEB_TOOLS: list[dict[str, Any]] = [
    {'name': 'offer_partners', 'description': 'List the partner websites that can book this kind of request, and show them on the customer\'s screen.',
     'parameters': {'type': 'object', 'properties': {'kind': {'type': 'string', 'enum': ['table', 'cab', 'bus', 'home']}}, 'required': ['kind']}},
    {'name': 'book_on_website', 'description': 'Start the browser agent on the partner website the customer chose, while the customer watches.',
     'parameters': {'type': 'object', 'properties': {
         'partner': {'type': 'string', 'enum': ['district', 'zomato', 'swiggy', 'uber', 'ola', 'redbus', 'urbancompany', 'dineout'], 'description': 'The partner named or selected by the customer. Use urbancompany for Urban Company or UrbanClap.'},
         'task': {'type': 'string', 'description': 'One complete English task with every detail the customer gave.'}},
         'required': ['partner', 'task']}},
    {'name': 'answer_website', 'description': 'Pass the customer\'s answer when a website update is waiting for approval. Use approve true only after a clear yes.',
     'parameters': {'type': 'object', 'properties': {'approve': {'type': 'boolean'}}, 'required': ['approve']}},
    {'name': 'tell_website', 'description': 'Pass what the customer just said to the website agent while it works: an answer to its question, or a new instruction or preference.',
     'parameters': {'type': 'object', 'properties': {'message': {'type': 'string', 'description': 'The customer\'s words, in English.'}}, 'required': ['message']}},
]

WEB_REQUESTS = {
    'home': re.compile(r'\burban\s*(?:company|clap)\b|\bhome\s+(?:service|repair)s?\b|अर्बन\s*(?:कंपनी|क्लैप)|அர்பன்\s*(?:கம்பெனி|கிளாப்)', re.I),
    'table': re.compile(r'\b(?:district|swiggy|zomato|dineout|table|restaurant|dinner|lunch)\b|टेबल|रेस्टोरेंट|மேசை|டேபிள்|உணவகம்', re.I),
    'cab': re.compile(r'\b(?:uber|ola|cab|taxi|ride)\b|कैब|டாக்ஸி|கார்', re.I),
    'bus': re.compile(r'\b(?:redbus|bus)\b|बस|பேருந்து', re.I),
}
# A caller can volunteer a credential even before the private tab opens. Keep it
# out of both the browser task and the summary supplied by the voice model.
PRIVATE_VALUE = re.compile(
    r'\b(?:otp|one[- ]time (?:password|code)|(?:upi )?pin|cvv|cvc)\s*(?:is|[:=])?\s*\d{3,8}\b'
    r'|\b(?:password|passcode|passphrase|upi id|username)\s*(?:is\b|[:=])\s*\S+'
    r'|(?<!\w)(?:\+?\d[ -]?){10,19}(?!\w)|\b[\w.+-]+@[\w.-]+\b', re.I)


def live_config(area: str, web: bool = False) -> dict[str, Any]:
    region = rules.region(area)
    caller = (f'This caller is in {area}, {region}. Cab places in {region}: {", ".join(partners.PLACES[region])}. '
              f'If a ticket request names only the destination, the origin is {partners.HOME_CITY[region]}.')
    vocabulary = ['geyser', 'haan', 'aamaa', 'nahi', 'illa', 'baje', 'District', 'Zomato', 'Swiggy Dineout', 'Uber', 'Ola', 'redBus', 'Urban Company', 'UrbanClap',
                  *rules.AREAS, *partners.ALL_PLACES, *partners.CITIES]
    declarations = DECLARATIONS + (WEB_TOOLS if web else [])
    return {
        'response_modalities': ['AUDIO'],
        'system_instruction': f'{SYSTEM}\n{caller}',
        'tools': [{'function_declarations': [{**item, 'behavior': 'BLOCKING'} for item in declarations]}],
        'input_audio_transcription': {'language_codes': ['en-IN', 'hi-IN', 'ta-IN'], 'custom_vocabulary': list(dict.fromkeys(vocabulary))},
        'output_audio_transcription': {},
    }


def gemini_connect() -> Connect:
    """Connects with GEMINI_API_KEY (or Vertex AI settings) from the environment; created lazily so tests need no key."""
    from google import genai
    client = genai.Client(http_options={'api_version': 'v1beta'})
    model = os.environ.get('GEMINI_LIVE_MODEL', 'gemini-3.8-live')
    return lambda config: client.aio.live.connect(model=model, config=config)


class Call:
    """One phone-call-like conversation: transcript bookkeeping, tool execution and timing."""

    def __init__(self, ws: WebSocket, desk: Desk, live: Any, session_id: str, language: str, area: str, agents: Any = None, device: str = '', helper: bool = False, helper_version: str = ''):
        self.ws, self.desk, self.live = ws, desk, live
        self.session_id, self.language, self.area = session_id, language, area
        self.agents, self.device, self.helper_version = agents, device, helper_version
        # The GharSaathi helper in the customer's Chrome, reached through this call's page.
        self.bridge: Any = None
        if helper and agents is not None:
            from .helper import Bridge
            self.bridge = Bridge(self.send)
        # The browser agent run started from this call, if any.
        self.web: Any = None
        self.web_lock = asyncio.Lock()
        self.web_runner: asyncio.Task[None] | None = None
        self.web_site: Any = None
        self.web_session = ''
        self.web_pending: str | None = None
        self.web_asked = 0
        self.web_question = False
        self.home_followup = ''
        self.web_narrated = 0.0
        self.request_kind = ''
        self.request_words: list[str] = []
        self.request_transcribed = asyncio.Event()
        self.last_website_task: tuple[str, str] | None = None
        self.heard = ''
        self.said = ''
        self.last_heard = 0.0
        self.replying = False
        self.reply_ms: int | None = None
        self.noise = 0.0
        self.client_at = time.monotonic()
        self.tasks: set[asyncio.Task[None]] = set()

    async def send(self, event: dict[str, Any]) -> None:
        with contextlib.suppress(*GONE):
            await self.ws.send_json(event)

    async def snapshot(self) -> None:
        await self.send({'type': 'session', 'session': await asyncio.to_thread(self.desk.session, self.session_id)})

    async def commit_customer(self) -> None:
        text, self.heard = self.heard.strip(), ''
        if text:
            # Capture caller input before the first await. An audio reply or a tool can
            # commit the pending transcription before book_on_website is scheduled.
            if self.web and self.web_site.kind == 'home' and not self.web.private:
                self.home_followup = PRIVATE_VALUE.sub('[private detail omitted]', text[:2000])
            elif not self.web:
                kind = next((kind for kind, pattern in WEB_REQUESTS.items() if pattern.search(text)), '')
                if not kind and rules.guess_category(text) in rules.HOME_SERVICES:
                    kind = 'home'
                if not self.request_kind or (kind and kind != self.request_kind):
                    self.request_words.clear()
                self.request_kind = kind or self.request_kind
                if len(self.request_words) >= REQUEST_TURNS:
                    del self.request_words[1]  # Keep the initiating request and the latest clarifications.
                self.request_words.append(PRIVATE_VALUE.sub('[private detail omitted]', text[:2000]))
            clarity = 0.5 if self.noise >= NOISY_FLOOR else 1.0
            await asyncio.to_thread(self.desk.add_turn, self.session_id, 'customer', text[:2000], clarity)
            await self.send({'type': 'caption', 'who': 'customer', 'text': text, 'final': True, 'clarity': clarity})

    async def commit_agent(self, interrupted: bool = False) -> None:
        text, self.said = self.said.strip(), ''
        latency, self.reply_ms = self.reply_ms, None
        self.replying = False
        if text:
            await asyncio.to_thread(self.desk.add_turn, self.session_id, 'agent', text[:2000], 1.0, latency)
            await self.send({'type': 'caption', 'who': 'agent', 'text': text, 'final': True, 'interrupted': interrupted})

    # Browser -> Gemini

    async def upstream(self) -> None:
        while True:
            message = await self.ws.receive()
            if message['type'] == 'websocket.disconnect':
                return
            if (chunk := message.get('bytes')) is not None:
                if 0 < len(chunk) <= MAX_AUDIO_CHUNK and len(chunk) % 2 == 0:
                    self.client_at = time.monotonic()
                    await self.live.send_realtime_input(audio=types.Blob(data=chunk, mime_type='audio/pcm;rate=16000'))
                continue
            try:
                data = json.loads(message.get('text') or '{}')
            except json.JSONDecodeError:
                continue
            match data.get('type'):
                case 'text':
                    text = str(data.get('text', '')).strip()[:MAX_TEXT]
                    if text:
                        self.client_at = time.monotonic()
                        self.heard += ' ' + text
                        self.last_heard = time.perf_counter()
                        await self.commit_customer()
                        self.request_transcribed.set()
                        await self.live.send_realtime_input(text=text)
                case 'end':
                    self.last_heard = time.perf_counter()
                    await self.live.send_realtime_input(audio_stream_end=True)
                case 'noise':
                    with contextlib.suppress(TypeError, ValueError):
                        self.noise = min(1.0, max(0.0, float(data.get('level', 0))))
                # Typed on screen and handed to the browser agent; never sent to Gemini.
                case 'agent_answer':
                    if self.web and data.get('kind') in ('phone', 'otp', 'takeover'):
                        self.web.answer({'type': 'answer', 'kind': data['kind'], 'value': str(data.get('value', ''))[:200]})
                case 'agent_pause':
                    if self.web and self.bridge and self.web_site.real:
                        self.web.request_pause()
                case 'agent_stop':
                    if self.web:
                        self.web.stop.set()
                case 'browser_result':
                    if self.bridge:
                        self.bridge.handle(data)
                case 'stop':
                    return

    # Gemini -> browser

    async def downstream(self) -> None:
        while True:
            async for message in self.live.receive():
                if message.tool_call:
                    task = asyncio.create_task(self.run_tools(message.tool_call.function_calls or []))
                    self.tasks.add(task)
                    task.add_done_callback(self.tasks.discard)
                content = message.server_content
                if not content:
                    continue
                if content.input_transcription and content.input_transcription.text:
                    self.request_transcribed.clear()
                    self.heard += content.input_transcription.text
                    self.last_heard = time.perf_counter()
                    await self.send({'type': 'caption', 'who': 'customer', 'text': self.heard.strip(), 'final': False})
                if content.input_transcription and content.input_transcription.finished:
                    self.request_transcribed.set()
                if content.interrupted:
                    await self.commit_agent(interrupted=True)
                    await self.send({'type': 'interrupted'})
                if audio := message.data:
                    if not self.replying:
                        self.replying = True
                        if self.last_heard:
                            self.reply_ms = round((time.perf_counter() - self.last_heard) * 1000)
                            await self.send({'type': 'latency', 'ms': self.reply_ms})
                        await self.commit_customer()
                    with contextlib.suppress(*GONE):
                        await self.ws.send_bytes(audio)
                if content.output_transcription and content.output_transcription.text:
                    self.said += content.output_transcription.text
                    await self.send({'type': 'caption', 'who': 'agent', 'text': self.said.strip(), 'final': False})
                if content.turn_complete:
                    await self.commit_customer()
                    self.request_transcribed.clear()
                    await self.commit_agent()
                    await self.snapshot()
                    await self.send({'type': 'turn_complete'})

    async def run_tools(self, calls: list[types.FunctionCall]) -> None:
        responses = []
        for call in calls:
            args = dict(call.args or {})
            wait_for_initial = call.name == 'book_on_website' and not self.web
            wait_for_followup = call.name == 'tell_website' and self.web and self.web_site.kind == 'home' and not self.web.private and not self.home_followup
            if (wait_for_initial or wait_for_followup) and not self.request_transcribed.is_set():
                # Live can issue a blocking tool before the final input transcription.
                with contextlib.suppress(TimeoutError):
                    await asyncio.wait_for(self.request_transcribed.wait(), TRANSCRIPT_GRACE_S)
            if call.name in ('confirm_booking', 'answer_website') and not self.heard.strip():
                # The model can hear "haan" slightly before its transcript arrives.
                deadline = time.perf_counter() + TRANSCRIPT_GRACE_S
                while not self.heard.strip() and time.perf_counter() < deadline:
                    await asyncio.sleep(0.1)
            await self.commit_customer()
            if call.name == 'offer_partners':
                result = await self.offer_partners(str(args.get('kind', 'table')))
            elif call.name == 'book_on_website':
                result = await self.book_on_website(str(args.get('partner', '')), str(args.get('task', '')).strip()[:300])
            elif call.name == 'tell_website':
                result = await self.tell_website(str(args.get('message', '')).strip()[:300])
            elif call.name == 'answer_website':
                result = await self.answer_website(bool(args.get('approve')))
            else:
                self.request_kind = ''
                self.request_words.clear()
                self.request_transcribed.clear()
                if call.name == 'classify_issue' and (await asyncio.to_thread(self.desk.session, self.session_id))['phase'] in CLOSED:
                    self.session_id = (await asyncio.to_thread(self.desk.start_session, self.language, self.area))['id']
                result = await asyncio.to_thread(dispatch, self.desk, self.session_id, call.name or '', args)
            await self.send({'type': 'tool', 'name': call.name, 'args': _redact(args), 'result': _redact(result)})
            responses.append(types.FunctionResponse(id=call.id, name=call.name, response=result))
            if call.name == 'get_quote' and result.get('needs_approval'):
                watcher = asyncio.create_task(self.await_approval(self.session_id))
                self.tasks.add(watcher)
                watcher.add_done_callback(self.tasks.discard)
        await self.snapshot()
        await self.live.send_tool_response(function_responses=responses)

    # Browser agent, started and approved from the call

    async def keep_alive(self) -> None:
        while True:
            await asyncio.sleep(KEEPALIVE_S / 3)
            if self.web and time.monotonic() - self.client_at > KEEPALIVE_S:
                self.client_at = time.monotonic()
                with contextlib.suppress(Exception):
                    await self.live.send_realtime_input(audio=types.Blob(data=SILENCE, mime_type='audio/pcm;rate=16000'))

    async def tell(self, note: str) -> None:
        with contextlib.suppress(Exception):
            await self.live.send_client_content(turns=[{'role': 'user', 'parts': [{'text': note}]}], turn_complete=True)

    def website_request(self, kind: str) -> str:
        words = self.request_words if not self.request_kind or self.request_kind == kind else self.request_words[-1:]
        return '\n'.join(words)

    async def home_emergency(self, task: str = '') -> dict[str, Any] | None:
        request = '\n'.join((self.website_request('home'), task)).strip()
        session = await asyncio.to_thread(self.desk.session, self.session_id)
        danger = rules.EMERGENCY.search(request)
        if danger:
            self.request_words.clear()
            self.request_kind = ''
        if session['emergency'] and (danger or not self.request_words):
            return {'emergency': True, 'next': 'This request was escalated. Give the safety advice and wait for the coordinator.'}
        if not danger:
            return None
        if session['phase'] not in ('listening', 'clarify'):
            self.session_id = (await asyncio.to_thread(self.desk.start_session, self.language, self.area))['id']
        return await asyncio.to_thread(self.desk.classify_issue, self.session_id, request[:500], emergency=True)

    async def offer_partners(self, kind: str) -> dict[str, Any]:
        from .browser_agent import REAL, urban_helper_supported
        if kind == 'home' and (emergency := await self.home_emergency()):
            return emergency
        if not self.agents:
            return {'error': 'Website booking is not available right now.'}
        if self.request_kind and self.request_kind != kind:
            self.request_words[:] = self.request_words[-1:]
        self.request_kind = kind
        self.request_transcribed.clear()
        listed = [{**item, 'available': self.bridge is not None if item['real'] else item['available']} for item in self.agents.catalogue(self.device)
                  if item['kind'] == kind and (not item['real'] or item['key'] in REAL)]
        for item in listed:
            if item['key'] == 'urbancompany' and not urban_helper_supported(self.helper_version):
                item['available'] = False
        if kind in ('cab', 'bus', 'home'):
            listed.append({'key': 'gharsaathi', 'name': 'GharSaathi partners (demo)', 'kind': kind, 'host': '', 'real': False, 'local': False, 'available': True, 'saved_login': False})
        await self.send({'type': 'agent', 'event': {'type': 'choose', 'kind': kind, 'partners': listed}})
        next_step = 'Offer the available choices unless the customer already named a partner. Never choose a demo partner for them.'
        if kind == 'home' and any(item['key'] == 'urbancompany' and not item['available'] for item in listed):
            next_step = ('Explain that Urban Company requires installing or updating the Chrome helper to 1.4.0 or newer and refreshing Studio. '
                         'Ask whether the customer wants to set that up or use the GharSaathi demo desk now.')
        return {'partners': [{'key': item['key'], 'name': item['name'] + ('' if item['available'] else ' (needs the latest GharSaathi helper in the customer\'s Chrome)'),
                              'available': item['available']} for item in listed], 'next': next_step}

    async def book_on_website(self, partner: str, task: str) -> dict[str, Any]:
        async with self.web_lock:
            return await self._start_website(partner, task)

    async def _start_website(self, partner: str, task: str) -> dict[str, Any]:
        from . import browser_agent
        if partner == 'urbancompany':
            if emergency := await self.home_emergency(task):
                return emergency
            if not self.bridge or not browser_agent.urban_helper_supported(self.helper_version):
                return {'error': 'Urban Company needs GharSaathi helper 1.4.0 or newer in the customer’s Chrome. Ask them to install or update it and refresh Studio.'}
        if not self.agents:
            return {'error': 'Website booking is not available right now.'}
        # A real partner opens in the customer's own Chrome when the helper is there.
        site = browser_agent.REAL.get(partner) if self.bridge else None
        site = site or self.agents.sites.get(partner)
        if not site or (site.real and (not self.bridge or partner not in browser_agent.REAL)):
            if partner in browser_agent.REAL:
                return {'error': f'{browser_agent.REAL[partner].name} needs the GharSaathi helper with single-window support. Ask them to install or update it once and refresh Studio, or offer a demo partner.'}
            return {'error': 'Unknown partner. Use a key from offer_partners.'}
        if self.web or (self.web_runner and not self.web_runner.done()):
            return {'error': 'A website booking is already in progress. Wait for its update.'}
        if not task:
            return {'error': 'Give one complete task with every detail the customer gave.'}
        task = PRIVATE_VALUE.sub('[private detail omitted]', task)
        proposed = (site.key, ' '.join(task.casefold().split()))
        if not self.request_words and self.last_website_task == proposed:
            return {'error': 'That website task has already run. Wait for a new customer request.'}
        original = self.website_request(site.kind)
        display = original or task
        instructions = display
        if original and original != task:
            instructions = (f'{original}\n\nLive summary: {task}\nUse the caller’s original words above for all choices and limits. '
                            'Later corrections take precedence. A request to browse or inspect gives no approval to book.')
        elif not original and site.kind == 'home':
            instructions = f'Browse only. Show options and wait for the caller.\n\nLive summary: {task}'
        if (await asyncio.to_thread(self.desk.session, self.session_id))['phase'] not in ('listening', 'clarify'):
            self.session_id = (await asyncio.to_thread(self.desk.start_session, self.language, self.area))['id']
        self.web_session, self.web_site, self.web = self.session_id, site, browser_agent.Control()
        self.home_followup = ''
        self.last_website_task = proposed
        self.request_kind = ''
        self.request_words.clear()
        self.request_transcribed.clear()
        category = {'cab': 'Cab', 'bus': 'Bus'}.get(site.kind, 'Restaurant table')
        service_area = None
        if site.kind == 'home':
            service = rules.guess_category(task) or rules.guess_category(display)
            category = service if service in rules.HOME_SERVICES else 'Home service'
            service_area = browser_agent.home_start_area(instructions, self.area)
        await asyncio.to_thread(self.desk.web_started, self.session_id, site.name, display, category, service_area)

        async def update(event: dict[str, Any]) -> None:
            if event.get('type') in ('opening', 'started'):
                event = {**event, 'task': display}
            await self.on_web(event)

        runner = asyncio.create_task(browser_agent.execute(self.agents, site, self.device, instructions, update, self.web, self.area, self.bridge))
        self.web_runner = runner
        self.tasks.add(runner)
        runner.add_done_callback(self.tasks.discard)
        return {'started': True, 'site': site.name,
                'next': f'Say in one short sentence that you are opening {site.name} on their screen, then wait for website updates.'}

    async def tell_website(self, message: str) -> dict[str, Any]:
        if not self.web:
            return {'error': 'No website task is running. Start one with book_on_website.'}
        if self.web.private:
            return {'error': 'The customer controls the private partner tab. Wait for them to resume in Studio.'}
        if self.web_site.kind == 'home':
            # Expanding a lookup into a booking must come from the caller, including when their voice and the Live summary use different languages.
            message, self.home_followup = self.home_followup, ''
            if not message:
                return {'error': 'No new caller instruction was transcribed. Ask the customer to repeat their preference.'}
        if not message:
            return {'error': 'Pass the customer\'s words.'}
        if self.web_question:
            self.web_question = False
            await self.web.answers.put({'type': 'answer', 'kind': 'choice', 'value': message})
        else:
            self.web.instructions.append(message)
        return {'ok': True, 'next': 'Say in a few words that you are doing it, then wait for website updates.'}

    async def answer_website(self, approve: bool) -> dict[str, Any]:
        if not self.web or self.web.private or not self.web_pending:
            return {'error': 'Nothing on the website is waiting for an answer.'}
        if approve and not await asyncio.to_thread(self.desk.customer_said_yes, self.web_session, self.web_asked):
            return {'error': 'The customer has not clearly said yes yet. Read the summary again and wait for a clear yes.'}
        kind, self.web_pending = self.web_pending, None
        self.web.answer({'type': 'answer', 'kind': kind, 'value': 'yes' if approve else 'no'})
        return {'ok': True, 'next': 'Say only that you are confirming it on the website now. Do not say it is booked until a website update says so.' if approve else 'Tell the customer nothing was booked.'}

    async def on_web(self, event: dict[str, Any]) -> None:
        await self.send({'type': 'agent', 'event': event})
        kind, session = event.get('type'), self.web_session
        if kind == 'ask':
            ask = event.get('kind')
            if ask in ('phone', 'otp'):
                await self.tell(f'Website update: the website needs the customer\'s {"mobile number" if ask == "phone" else "OTP"}. Ask them to type it in the box on screen, not to say it aloud.')
            elif ask == 'choice':
                self.home_followup = ''
                self.web_question = True
                guidance = 'Ask it in their language and wait.'
                if self.web_site and self.web_site.kind == 'home':
                    guidance += (' Read each listed service name in full with its own exact amount, including “starts at” where stated. '
                                 'Preserve the stated catalogue area. If a price or local availability is missing, refer the caller to the catalogue without guessing.')
                await self.tell(f'Website question for the customer: {event.get("reason")} {guidance} Then call tell_website with their answer in English.')
            elif ask in ('confirm', 'check'):
                self.web_pending, self.web_asked = ask, self.desk.clock()
                if ask == 'confirm':
                    booking = event.get('booking') or {}
                    price = booking.get('price')
                    await asyncio.to_thread(self.desk.web_review, session, str(booking.get('venue') or self.web_site.name), str(booking.get('when') or ''), booking.get('guests'),
                                            price if isinstance(price, int) else None, str(booking.get('from_place') or ''), str(booking.get('to_place') or ''))
                    await self.snapshot()
                    real = ' This books on their real account.' if self.web_site.real else ''
                    await self.tell(f'Website update: the booking is filled in and waiting for approval: {event.get("summary")}.{real} Read it to the customer in their language, ask for a clear yes, then call answer_website.')
                else:
                    await self.tell(f'Website update: before the next step the website agent needs the customer\'s OK: {event.get("summary")}. Ask them, then call answer_website.')
            else:
                self.web_pending, self.web_question = None, False
                self.home_followup = ''
                if self.web_site.real and self.bridge:
                    await self.tell(f'Website update: {event.get("reason")}. The customer controls the partner tab. Ask them to choose Resume Saathi in Studio when finished. Never ask them for private details.')
                else:
                    await self.tell(f'Website update: {event.get("reason")}. Ask the customer to use the box on screen.')
        elif kind == 'step' and not self.web_pending and not self.web_question and time.monotonic() - self.web_narrated > NARRATE_S:
            self.web_narrated = time.monotonic()
            await self.tell(f'Website update (progress only): {event.get("intent")}. Say in a few words what you are doing on {self.web_site.name}. Do not ask anything.')
        elif kind in ('done', 'error'):
            summary = str(event.get('summary') or event.get('message') or '')
            reference = event.get('reference')
            booked = None
            browsed = kind == 'done' and event.get('browsed') is True and not event.get('stopped') and not reference
            if kind == 'done' and not event.get('stopped') and reference:
                with contextlib.suppress(Refused, NotFound):
                    if event.get('handed_back') and not event.get('booking'):
                        # Details from a review before the customer took over can be stale.
                        # The current page attests only to this partner and its reference.
                        await asyncio.to_thread(self.desk.web_review, session, self.web_site.name, '', None)
                    booked = await asyncio.to_thread(self.desk.web_booked, session, self.web_site.name, reference)
            if browsed:
                await asyncio.to_thread(self.desk.web_search_finished, session, summary)
            elif not booked:
                await asyncio.to_thread(self.desk.web_stopped, session, summary or 'The website booking stopped.')
            await self.commit_customer()
            self.web, self.web_pending, self.web_question = None, None, False
            await self.snapshot()
            if booked:
                await self.tell(f'Website update: booked on {self.web_site.name} with reference {reference}. Tell the customer the verified reference.')
            elif browsed:
                await self.tell(f'Website search on {self.web_site.name}: {summary} Share the search result with the customer.')
            elif self.web_site.real:
                await self.tell(f'Website update: {summary} A booking was not verified by Studio. Ask the customer to check with the partner before trying again.')
            else:
                await self.tell(f'Website update: {summary} Nothing was booked. Tell the customer briefly.')

    async def await_approval(self, session_id: str) -> None:
        while True:
            await asyncio.sleep(APPROVAL_POLL_S)
            session = await asyncio.to_thread(self.desk.session, session_id)
            if session['phase'] == 'approval':
                continue
            if session['phase'] == 'drafting':
                note = f'Coordinator update: the estimate was approved at {rules.estimate(session["price_low"], session["price_high"])}. Tell the customer, agree a slot, then call propose_booking.'
            else:
                note = 'Coordinator update: the estimate was declined, so no visit will be booked. Tell the customer politely.'
            await self.snapshot()
            await self.live.send_client_content(turns=[{'role': 'user', 'parts': [{'text': note}]}], turn_complete=True)
            return


class Lines:
    """Caps concurrent and hourly calls so a public link cannot run up the Gemini bill."""

    def __init__(self, limit: int, per_hour: int = 60):
        self.limit, self.per_hour, self.busy = limit, per_hour, 0
        self.started: list[float] = []

    @contextlib.contextmanager
    def take(self):
        now = time.monotonic()
        self.started = [at for at in self.started if now - at < 3600]
        if len(self.started) >= self.per_hour:
            raise Refused('The hourly call limit for this demo has been reached. Please try again later.')
        if self.busy >= self.limit:
            raise Refused('All lines are busy. Please try again in a minute.')
        self.started.append(now)
        self.busy += 1
        try:
            yield
        finally:
            self.busy -= 1


async def serve(ws: WebSocket, desk: Desk, connect: Callable[[], Connect], origins: list[str], lines: Lines, agents: Any = None) -> None:
    from .browser_agent import HANDOFF_PROTOCOL
    origin = ws.headers.get('origin', '')
    # The deployed site talks to its own host; anything else must be listed explicitly.
    same_site = urlsplit(origin).netloc == ws.headers.get('host') and urlsplit(origin).scheme in ('http', 'https')
    if origin not in origins and not same_site:
        await ws.close(code=1008)
        return
    await ws.accept()
    try:
        start = await asyncio.wait_for(ws.receive_json(), 10)
        language, area = str(start.get('language', '')), str(start.get('area', ''))
        # Lets a partner sign-in saved by the browser agent be reused on this device.
        device = str(start.get('device', ''))
        if not re.fullmatch(r'[A-Za-z0-9-]{16,64}', device):
            device = secrets.token_hex(12)
        with lines.take():
            session = await asyncio.to_thread(desk.start_session, language, area)
            async with connect()(live_config(area, web=agents is not None)) as live:
                call = Call(ws, desk, live, session['id'], language, area, agents, device, start.get('helper') == HANDOFF_PROTOCOL,
                            start.get('helper_version', ''))
                await call.send({'type': 'ready', 'session': session})
                tasks = [asyncio.create_task(call.upstream()), asyncio.create_task(call.downstream())]
                keeper = asyncio.create_task(call.keep_alive())
                call.tasks.add(keeper)
                done, pending = await asyncio.wait(tasks, timeout=MAX_CALL_SECONDS, return_when=asyncio.FIRST_COMPLETED)
                for task in [*pending, *call.tasks]:
                    task.cancel()
                if call.bridge:
                    call.bridge.close()
                for task in done:
                    if task.exception():
                        raise task.exception()  # type: ignore[misc]
                await call.commit_customer()
                await call.commit_agent()
    except (Refused, NotFound) as error:
        await _fail(ws, str(error))
    except Exception:
        log.exception('Live call failed')
        await _fail(ws, 'The voice service is unavailable right now. Please try again.')
    finally:
        with contextlib.suppress(*GONE):
            await ws.close()


async def _fail(ws: WebSocket, message: str) -> None:
    with contextlib.suppress(*GONE):
        await ws.send_json({'type': 'error', 'message': message})


def _redact(values: dict[str, Any]) -> dict[str, Any]:
    """The confirmation token stays between the model and the server; the browser never sees it."""
    return {key: value for key, value in values.items() if key != 'confirmation_token'}
