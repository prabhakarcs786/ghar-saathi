"""Gemini Live bridge: browser audio <-> Gemini Live, with every tool call executed on the booking desk."""
import asyncio
import contextlib
import json
import logging
import os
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
APPROVAL_POLL_S = 1.5
CLOSED = ('confirmed', *rules.TERMINAL)
# Raised when sending to a browser that has already hung up.
GONE = (RuntimeError, WebSocketDisconnect)

SYSTEM = f"""You are Saathi, the voice booking agent of GharSaathi in Bengaluru and Delhi NCR.
Customers call to book home services (plumbing, electrical, AC service, cleaning), a restaurant table, or travel (cab, train, bus, flight).
They speak English, Hindi, Hinglish, Tamil or Tanglish and may switch mid-sentence.
Reply in the language and style the customer is using. Keep every reply to one or two short spoken sentences.

Work only through the tools, in this order: classify_issue, check_duplicate, find_providers, get_quote, propose_booking, confirm_booking.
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
"""


def live_config(area: str) -> dict[str, Any]:
    region = rules.region(area)
    caller = (f'This caller is in {area}, {region}. Cab places in {region}: {", ".join(partners.PLACES[region])}. '
              f'If a ticket request names only the destination, the origin is {partners.HOME_CITY[region]}.')
    vocabulary = ['geyser', 'haan', 'aamaa', 'nahi', 'illa', 'baje', *rules.AREAS, *partners.ALL_PLACES, *partners.CITIES]
    return {
        'response_modalities': ['AUDIO'],
        'system_instruction': f'{SYSTEM}\n{caller}',
        'tools': [{'function_declarations': [{**item, 'behavior': 'BLOCKING'} for item in DECLARATIONS]}],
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

    def __init__(self, ws: WebSocket, desk: Desk, live: Any, session_id: str, language: str, area: str):
        self.ws, self.desk, self.live = ws, desk, live
        self.session_id, self.language, self.area = session_id, language, area
        self.heard = ''
        self.said = ''
        self.last_heard = 0.0
        self.replying = False
        self.reply_ms: int | None = None
        self.noise = 0.0
        self.tasks: set[asyncio.Task[None]] = set()

    async def send(self, event: dict[str, Any]) -> None:
        with contextlib.suppress(*GONE):
            await self.ws.send_json(event)

    async def snapshot(self) -> None:
        await self.send({'type': 'session', 'session': await asyncio.to_thread(self.desk.session, self.session_id)})

    async def commit_customer(self) -> None:
        text, self.heard = self.heard.strip(), ''
        if text:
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
                        self.heard += ' ' + text
                        self.last_heard = time.perf_counter()
                        await self.commit_customer()
                        await self.live.send_realtime_input(text=text)
                case 'end':
                    self.last_heard = time.perf_counter()
                    await self.live.send_realtime_input(audio_stream_end=True)
                case 'noise':
                    with contextlib.suppress(TypeError, ValueError):
                        self.noise = min(1.0, max(0.0, float(data.get('level', 0))))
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
                    self.heard += content.input_transcription.text
                    self.last_heard = time.perf_counter()
                    await self.send({'type': 'caption', 'who': 'customer', 'text': self.heard.strip(), 'final': False})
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
                    await self.commit_agent()
                    await self.snapshot()
                    await self.send({'type': 'turn_complete'})

    async def run_tools(self, calls: list[types.FunctionCall]) -> None:
        responses = []
        for call in calls:
            args = dict(call.args or {})
            if call.name == 'confirm_booking' and not self.heard.strip():
                # The model can hear "haan" slightly before its transcript arrives.
                deadline = time.perf_counter() + TRANSCRIPT_GRACE_S
                while not self.heard.strip() and time.perf_counter() < deadline:
                    await asyncio.sleep(0.1)
            await self.commit_customer()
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


async def serve(ws: WebSocket, desk: Desk, connect: Callable[[], Connect], origins: list[str], lines: Lines) -> None:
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
        with lines.take():
            session = await asyncio.to_thread(desk.start_session, language, area)
            async with connect()(live_config(area)) as live:
                call = Call(ws, desk, live, session['id'], language, area)
                await call.send({'type': 'ready', 'session': session})
                tasks = [asyncio.create_task(call.upstream()), asyncio.create_task(call.downstream())]
                done, pending = await asyncio.wait(tasks, timeout=MAX_CALL_SECONDS, return_when=asyncio.FIRST_COMPLETED)
                for task in [*pending, *call.tasks]:
                    task.cancel()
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
