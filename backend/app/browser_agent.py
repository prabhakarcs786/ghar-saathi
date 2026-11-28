"""Browser agent: Gemini Computer Use operates a partner website in a real browser for the customer.

Guard rails enforced here, not only in the prompt:
- the model never types a phone number, OTP or password; the customer's own entry is typed by the server;
- a click on a final Confirm / Place order / Pay control is blocked until the customer approves a summary;
- top-level navigation is limited to the partner website.
"""
import asyncio
import base64
import contextlib
import logging
import os
import re
import shutil
import time
from collections.abc import AsyncIterator, Awaitable, Callable
from dataclasses import dataclass, replace
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

from fastapi import WebSocket

from . import dineout, rules
from .desk import NotFound, Refused
from .live import GONE, Lines

log = logging.getLogger('gharsaathi.agent')
WIDTH, HEIGHT = 1100, 760
MAX_STEPS = 45
RUN_SECONDS = 420
ANSWER_SECONDS = 240
MODEL_SECONDS = 22
HANDOFF_PROTOCOL = 'partner-handoff-v2'
DECISION_SECONDS = 45
MAX_MODEL_ATTEMPTS = 3
# Screenshots kept in the conversation; older ones are dropped to keep each request small.
KEEP_SCREENSHOTS = 3
DEVICE = re.compile(r'[A-Za-z0-9-]{16,64}')
MODEL_ISSUES = {
    'rate_limit': 'The website AI reached a provider limit.',
    'overload': 'The website AI is temporarily overloaded.',
    'server_error': 'The website AI returned a server error.',
    'timeout': 'The website AI did not respond in time.',
    'network': 'The connection to the website AI was interrupted.',
    'empty_response': 'The website AI returned no next step.',
}
KEYS = {'enter': 'Enter', 'return': 'Enter', 'tab': 'Tab', 'esc': 'Escape', 'escape': 'Escape', 'backspace': 'Backspace', 'delete': 'Delete',
        'space': 'Space', 'up': 'ArrowUp', 'down': 'ArrowDown', 'left': 'ArrowLeft', 'right': 'ArrowRight', 'pageup': 'PageUp', 'pagedown': 'PageDown',
        'home': 'Home', 'end': 'End', 'ctrl': 'Control', 'control': 'Control', 'cmd': 'Meta', 'command': 'Meta', 'meta': 'Meta', 'alt': 'Alt', 'shift': 'Shift'}
# Reads what is under a point (or focused): whether it is a final booking/payment control or a sign-in field.
PROBE = r"""([x, y, final]) => {
  const el = x === null ? document.activeElement : document.elementFromPoint(x, y);
  if (!el || el === document.body || el === document.documentElement) return null;
  const control = el.closest('button, a, input, [role=button], label, select, textarea, geolocation, permission') || el;
  const field = el.closest('input, textarea, [contenteditable=true]') || (control.tagName === 'LABEL' ? control.control : null);
  const text = (control.innerText || control.value || control.getAttribute('aria-label') || '').trim().slice(0, 80);
  const hint = field ? [field.type, field.name, field.id, field.autocomplete, field.getAttribute('inputmode'), field.placeholder, field.getAttribute('aria-label'), ...[...(field.labels || [])].map(label => label.innerText)].join(' ') : '';
  const words = hint.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]/g, ' ');
  const locationField = /\b(?:city|locality|location|area|landmark|neighbou?rhood|address|postcode|postal code|pin ?code)\b/i.test(words) && !/\b(?:restaurants?|venues?|cuisines?|dishes|pick ?up|drop ?off|destination)\b/i.test(words);
  const search = !locationField && /search|restaurant name/i.test(hint);
  const deviceLocation = control.matches('geolocation, permission[type~="geolocation" i]');
  const clickable = control.matches('button, a, input[type=submit], input[type=button], [role=button]');
  const active = document.activeElement, box = active && active.matches('input, textarea, [contenteditable=""], [contenteditable=true]') ? active.getBoundingClientRect() : null;
  const here = !!box && (field ? active === field : x !== null && x >= box.left - 30 && x <= box.right + 30 && y >= box.top - 30 && y <= box.bottom + 30);
  const payment = (!!field && /cc-|card[\s_-]?(?:number|num|holder|no\b)|expir(?:ation|y|es?)|cvv|cvc|(?:\b|_)(?:upi|vpa)/i.test(hint)) || (clickable && /\b(pay(?:ment)?|checkout|check out|upi)\b/i.test(text));
  return {text: locationField ? '' : text, here, payment, locationField, search, deviceLocation, final: clickable && new RegExp(final, 'i').test(text), credential: !!field && /otp|one[- ]time|phone|mobile|password|username|\btel\b/i.test(hint)};
}"""
FIELDS = {'phone': 'input[autocomplete=tel], input[type=tel], input[name*=phone i], input[name*=mobile i]',
          'otp': 'input[autocomplete=one-time-code], input[name*=otp i], input[id*=otp i]'}
TEXT = """() => (document.querySelector('main,[role=main]') || document.body)?.innerText || ''"""
FOCUSED = "() => !!document.activeElement && document.activeElement.matches('input, textarea, [contenteditable=\"\"], [contenteditable=true]')"
# Applied to every screenshot, so the number and OTP the customer typed never reach Gemini or the logs as pixels.
HIDE = f'{FIELDS["phone"]}, {FIELDS["otp"]}, input[type=password] {{ -webkit-text-security: disc !important; }}'
# Live-view frames for the customer, at most this often; they are never sent to Gemini.
FRAME_SECONDS = 0.25
SYSTEM = """You are the browser agent of GharSaathi, a voice booking assistant in India. You operate the website {site} in a web browser for the customer.

Rules you must follow:
1. Stay on {site}. Do not open other websites.
2. On a real partner, call ask_user with kind "takeover" for any sign-in, verification or payment. The customer uses their own partner tab. Never type a credential or payment detail. On the demo site, use kind "phone" or "otp" for its demo sign-in.
3. Before the final action that books, orders or pays (for example "Confirm booking", "Place order", "Pay"), call ready_to_confirm with a one-line summary of exactly what will be booked: place, day, time, number of people or items, and price. Click the final button only after the result says the customer approved, and click it once.
4. Never solve CAPTCHAs, accept terms or cookie consent for the customer, or enter card or UPI details. Call ask_user with kind "takeover" and explain.
   If payment is needed, call ready_to_confirm first; after approval, call ask_user with kind "takeover" so the customer pays in the browser window themselves.
5. If something is not specified (for example the exact time), pick the most sensible available option and say so in the ready_to_confirm summary; the customer can decline.
6. If you are stuck after a few attempts, call ask_user with kind "takeover". Close app-install banners and pop-ups that block the page.
7. When finished, reply with one short sentence that includes the booking ID shown on the page.
8. The customer is on a voice call with you and watches every step. When the task leaves a real choice open (which restaurant, bus, slot, seat or car type),
   call ask_user with kind "choice" and one short question naming the top 2 or 3 options with time and price, then follow the answer.
9. A function result may contain "customer_says": a new instruction the customer just spoke. Follow it from the next step.
10. If the customer asks to keep the current city or location, read the listings already visible. You may dismiss a location prompt. If you need another city to continue, ask the customer before changing it."""
FUNCTIONS: list[dict[str, Any]] = [
    {'name': 'ask_user', 'description': 'Ask the customer: to type their mobile number or OTP into the focused field themselves, to choose between options (kind "choice", answered by voice), or to take over a step you must not do.',
     'parameters_json_schema': {'type': 'object', 'properties': {'kind': {'type': 'string', 'enum': ['phone', 'otp', 'choice', 'takeover']}, 'reason': {'type': 'string'}}, 'required': ['kind', 'reason']}},
    {'name': 'ready_to_confirm', 'description': 'Show the customer exactly what will be booked and wait for approval before the final confirm, order or pay click.',
     'parameters_json_schema': {'type': 'object', 'properties': {
         'summary': {'type': 'string', 'description': 'One line: place, day, time, people or items, price.'},
         'venue': {'type': 'string', 'description': 'Restaurant or provider name as shown on the page.'},
         'when': {'type': 'string', 'description': 'Day and time as shown on the page, for example "Tomorrow, 8:00 PM".'},
         'guests': {'type': 'integer', 'description': 'Number of people.'},
         'from_place': {'type': 'string', 'description': 'Pickup or origin, for cabs and buses.'},
         'to_place': {'type': 'string', 'description': 'Drop or destination, for cabs and buses.'},
         'price': {'type': 'integer', 'description': 'Total price in rupees as shown on the page, if any.'}},
         'required': ['summary']}},
]


def model_config(system: str) -> Any:
    from google.genai import types
    return types.GenerateContentConfig(system_instruction=system, automatic_function_calling=types.AutomaticFunctionCallingConfig(disable=True), tools=[
        types.Tool(computer_use=types.ComputerUse(environment=types.Environment.ENVIRONMENT_BROWSER, enable_prompt_injection_detection=True)),
        types.Tool(function_declarations=[types.FunctionDeclaration(**item) for item in FUNCTIONS])])


class Blocked(Exception):
    """An action the guard rails refused; the model is told why and can recover."""


class InputNotChanged(Exception):
    """The proposed text action did not change an editable field."""


class SearchStalled(InputNotChanged):
    """The same website search has already had its recovery attempt."""


class Stopped(Exception):
    """The run ends; the message is shown to the customer."""


class HandoffRequested(Exception):
    """Stop using this observation and let the customer work privately in the partner tab."""


def model_issue(error: Exception) -> str | None:
    code = getattr(error, 'code', None)
    if isinstance(error, TimeoutError) or code in (408, 504) or type(error).__name__ in ('ConnectTimeout', 'ReadTimeout', 'WriteTimeout', 'PoolTimeout'):
        return 'timeout'
    if code == 429:
        return 'rate_limit'
    if code == 503:
        return 'overload'
    if code in (500, 502):
        return 'server_error'
    if isinstance(error, ConnectionError) or type(error).__name__ in ('ConnectError', 'ReadError', 'WriteError', 'RemoteProtocolError', 'ServerDisconnectedError'):
        return 'network'
    return None


@dataclass(frozen=True)
class Site:
    key: str
    name: str
    start: str
    hosts: tuple[str, ...]
    path: str = '/'
    # A visible browser with an on-disk profile, for the customer's own account on their own machine.
    local: bool = False
    kind: str = 'table'
    # A real partner: the customer's real account, real bookings and real money.
    real: bool = False
    final: str = r'\b(confirm|place order|pay|proceed to pay|complete booking|book now)\b'

    def allows(self, url: str) -> bool:
        parts = urlsplit(url)
        if parts.scheme not in ('http', 'https'):
            return url == 'about:blank'
        host = (parts.hostname or '').lower()
        return any(parts.netloc.lower() == h or host == h or host.endswith('.' + h) for h in self.hosts) and parts.path.startswith(self.path)

    def start_for(self, area: str) -> str:
        ncr = area == 'Delhi NCR' or (area in rules.AREAS and rules.region(area) == 'Delhi NCR')
        return self.start.format(city='ncr' if ncr else 'bangalore', region='delhi-ncr' if ncr else 'bangalore')

    @property
    def host(self) -> str:
        return (urlsplit(self.start).hostname or '').removeprefix('www.')


# Real partners refuse automated browsers from cloud servers, so they run in a visible Chrome on the customer's own computer.
REAL_FINAL = r'\b(confirm|place order|pay|proceed|complete booking|book now|book (a |your )?(table|ride|seats?|tickets?)|reserve|request)\b'
REAL = {site.key: site for site in (
    Site('district', 'District', 'https://www.district.in/dining/{city}/restaurants', ('district.in',), local=True, kind='table', real=True, final=REAL_FINAL),
    Site('zomato', 'Zomato', 'https://www.zomato.com/{city}/restaurants', ('zomato.com',), local=True, kind='table', real=True, final=REAL_FINAL),
    Site('swiggy', 'Swiggy Dineout', 'https://www.swiggy.com/dineout', ('swiggy.com',), local=True, kind='table', real=True, final=REAL_FINAL),
    Site('uber', 'Uber', 'https://m.uber.com/', ('uber.com',), local=True, kind='cab', real=True, final=REAL_FINAL),
    Site('ola', 'Ola', 'https://book.olacabs.com/', ('olacabs.com',), local=True, kind='cab', real=True, final=REAL_FINAL),
    Site('redbus', 'redBus', 'https://www.redbus.in/', ('redbus.in',), local=True, kind='bus', real=True, final=REAL_FINAL),
    Site('urbancompany', 'Urban Company', 'https://www.urbancompany.com/{region}', ('urbancompany.com',), local=True, kind='home', real=True,
         final=REAL_FINAL + r'|^(?:book|schedule)$|\b(?:book|schedule|submit) (?:(?:a|an|the|this|your) )?(?:service|visit|appointment|professional|booking)\b'),
)}
CENTRES = {'Bengaluru': (12.9716, 77.5946), 'Delhi NCR': (28.6139, 77.2090)}


def urban_helper_supported(version: Any) -> bool:
    if not isinstance(version, str) or not re.fullmatch(r'\d{1,5}(?:\.\d{1,5}){0,3}', version):
        return False
    parts = tuple(int(part) for part in version.split('.'))
    return parts + (0,) * (4 - len(parts)) >= (1, 4, 0, 0)


def sites_from_env(port: str) -> dict[str, Site]:
    base = os.environ.get('GHARSAATHI_SELF_URL', f'http://127.0.0.1:{port}').rstrip('/')
    sites = {'dineout': Site('dineout', 'Saathi Dineout (demo)', f'{base}{dineout.PREFIX}/', (urlsplit(base).netloc.lower(),), dineout.PREFIX)}
    if os.environ.get('GHARSAATHI_AGENT_REAL_SITES', '').lower() in ('1', 'true', 'yes'):
        sites.update(REAL)
    own = os.environ.get('GHARSAATHI_AGENT_OWN_SITE', '')
    if own:
        host = (urlsplit(own).hostname or '').lower().removeprefix('www.')
        sites['own'] = Site('own', f'Your own account on {host}', own, (host,), '/', local=True, real=True, final=REAL_FINAL)
    return sites


class Agents:
    """Shared browser, saved sign-ins per device and site, and limits on concurrent runs."""

    def __init__(self, sites: dict[str, Site], models: list[str], lines: Lines, profile_dir: Path, client: Any = None):
        self.sites, self.models, self.lines, self.profile_dir = sites, models, lines, profile_dir
        self.profiles: dict[str, dict[str, Any]] = {}
        self._client, self._playwright, self._browser = client, None, None
        self._lock = asyncio.Lock()

    def client(self) -> Any:
        if self._client is None:
            from google import genai
            provider = os.environ.get('GHARSAATHI_AGENT_PROVIDER', 'developer')
            http_options = {'retry_options': {'attempts': 1}}
            if provider == 'vertex':
                project = os.environ.get('GHARSAATHI_VERTEX_PROJECT')
                location = os.environ.get('GHARSAATHI_VERTEX_LOCATION')
                if not project or not location:
                    raise ValueError('Vertex website bookings require GHARSAATHI_VERTEX_PROJECT and GHARSAATHI_VERTEX_LOCATION.')
                self._client = genai.Client(vertexai=True, project=project, location=location, http_options=http_options)
            elif provider == 'developer':
                self._client = genai.Client(vertexai=False, http_options=http_options)
            else:
                raise ValueError('GHARSAATHI_AGENT_PROVIDER must be vertex or developer.')
        return self._client

    async def _start(self) -> Any:
        async with self._lock:
            if self._playwright is None:
                from playwright.async_api import async_playwright
                self._playwright = await async_playwright().start()
            return self._playwright

    async def _shared_browser(self) -> Any:
        playwright = await self._start()
        async with self._lock:
            if self._browser is None or not self._browser.is_connected():
                self._browser = await playwright.chromium.launch(args=['--disable-dev-shm-usage'])
            return self._browser

    def saved(self, device: str, site: Site) -> bool:
        return (self.profile_dir / site.key).is_dir() if site.local else f'{device}:{site.key}' in self.profiles

    def catalogue(self, device: str = '') -> list[dict[str, Any]]:
        """Every partner, with whether this server can open it and what this browser has stored for it."""
        listed = (REAL | self.sites).values()
        # A local Chrome profile may or may not hold a sign-in, so it is reported as stored browser data only.
        return [{'key': site.key, 'name': site.name, 'kind': site.kind, 'host': site.host, 'real': site.real, 'local': site.local, 'available': site.key in self.sites,
                 'saved_login': bool(device) and site.key in self.sites and not site.local and self.saved(device, site),
                 'profile': site.key in self.sites and site.local and self.saved(device, site)} for site in listed]

    def forget(self, device: str, site_key: str) -> None:
        site = self.sites.get(site_key)
        if site and site.local:
            shutil.rmtree(self.profile_dir / site.key, ignore_errors=True)
        self.profiles.pop(f'{device}:{site_key}', None)

    async def _local_context(self, site: Site, options: dict[str, Any]) -> Any:
        playwright = await self._start()
        folder = self.profile_dir / site.key
        folder.mkdir(parents=True, exist_ok=True)
        channel = os.environ.get('GHARSAATHI_AGENT_CHANNEL', 'chrome') or None
        try:
            return await playwright.chromium.launch_persistent_context(str(folder), headless=False, channel=channel, **options)
        except Exception:
            log.warning('Chrome channel %s unavailable; using bundled Chromium', channel)
            return await playwright.chromium.launch_persistent_context(str(folder), headless=False, **options)

    @contextlib.asynccontextmanager
    async def page(self, site: Site, device: str, area: str = '') -> AsyncIterator[Any]:
        key = f'{device}:{site.key}'
        latitude, longitude = CENTRES[rules.region(area) if area in rules.AREAS else 'Bengaluru']
        options = {'viewport': {'width': WIDTH, 'height': HEIGHT}, 'locale': 'en-IN', 'timezone_id': 'Asia/Kolkata',
                   'geolocation': {'latitude': latitude, 'longitude': longitude}, 'permissions': ['geolocation']}
        if site.local:
            context = await self._local_context(site, options)
        else:
            context = await (await self._shared_browser()).new_context(storage_state=self.profiles.get(key), **options)

        async def keep_on_site(route: Any) -> None:
            request = route.request
            with contextlib.suppress(Exception):
                if request.is_navigation_request() and request.frame.parent_frame is None and not site.allows(request.url):
                    await route.abort('blockedbyclient')
                    return
            await route.continue_()

        await context.route('**/*', keep_on_site)
        page = context.pages[0] if context.pages else await context.new_page()
        try:
            try:
                response = await page.goto(site.start_for(area), wait_until='domcontentloaded')
            except Exception as error:
                raise Refused(f'{site.name} did not open in the automated browser ({str(error).splitlines()[0][:80]}). Choose another partner.') from error
            if response and response.status in (401, 403, 429):
                raise Refused(f'{site.name} refused the automated browser (HTTP {response.status}). Choose another partner.')
            yield page
        finally:
            if not site.local:
                with contextlib.suppress(Exception):
                    self.profiles[key] = await context.storage_state()
            with contextlib.suppress(Exception):
                await context.close()

    async def close(self) -> None:
        with contextlib.suppress(Exception):
            if self._browser:
                await self._browser.close()
            if self._playwright:
                await self._playwright.stop()


class Control:
    """The customer's side of a run: typed answers in, spoken instructions in, stop requests."""

    def __init__(self) -> None:
        self.answers: asyncio.Queue[dict[str, Any]] = asyncio.Queue()
        self.stop = asyncio.Event()
        self.pause = asyncio.Event()
        self.private = False
        self.awaiting_resume = False
        self.instructions: list[str] = []

    def request_pause(self) -> None:
        if not self.private:
            self.pause.set()

    def answer(self, message: dict[str, Any]) -> None:
        if self.private:
            if not self.awaiting_resume or message.get('kind') != 'takeover' or message.get('value') != 'resume':
                return
            self.awaiting_resume = False
        self.answers.put_nowait(message)


Emit = Callable[[dict[str, Any]], Awaitable[None]]
REFERENCE = re.compile(r'\b[A-Z]{2,5}-\d{3,}\b')
# Only a labelled reference rendered by the partner can be recorded.
REAL_REFERENCE = re.compile(r'\b(?:booking|reference|ticket|trip|ride|order|pnr|confirmation)\s*(?:id|no\.?|number|code|reference)?\s*(?:is\b|:)?\s*#?([A-Z0-9][A-Z0-9-]{4,63})\b', re.I)
UNCONFIRMED = re.compile(r'\b(?:booking|reservation|trip|ride|order|payment|transaction)\s*(?:status\s*[:·-]?\s*|(?:is|was|has been)\s+)?(?:failed|unsuccessful|pending|declined|cancelled|canceled)\b|\b(?:awaiting|pending)\s+(?:payment|confirmation)\b', re.I)
CONFIRMED = re.compile(r'\b(?:booking|reservation|table|trip|ride|order|ticket|seat)\s+(?:(?:is|was|has been|is now)\s+)?(?:confirmed|booked|reserved|placed|successful|confirmation)\b|\b(?:successfully\s+(?:booked|reserved)|(?:your\s+)?driver\s+is\s+(?:on the way|arriving))\b', re.I)
HISTORY_HEADING = re.compile(r'^(?:(?:my|your|past|previous|all)\s+(?:bookings|reservations|trips|rides|orders|tickets)|(?:booking|order|trip|ride|ticket)\s+history)$', re.I)
HISTORY_PATH = re.compile(r'/(?:history|past[-_](?:bookings|reservations|trips|rides|orders|tickets))(?:/|$)|/(?:my[-_])?(?:bookings|reservations|trips|rides|orders|tickets)/?$', re.I)
LOCATION = r'(?:(?:the|my|your|current|selected|default|browsing|site)\s+)*(?:city|location)\b'
KEEP_LOCATION = re.compile(r"\b(?:do not|don['’]t|never|without)\s+(?:change|changing|switch|switching|set|setting)\s+" + LOCATION
                           + r'|\b(?:keep|leave)\s+' + LOCATION + r'\s+(?:unchanged|as (?:it )?is|alone|the same)\b'
                           + r'|\bkeep\s+(?:the |my )?(?:current|same|selected)\s+(?:city|location)\b', re.I)
ALLOW_LOCATION = re.compile(r'^\s*(?:(?:actually|yes|okay|ok|please|now|instead)[,\s]+)*(?:change|switch|set|update)\s+'
                            + LOCATION + r'(?:\s+to\s+\S|[.!]?\s*$)', re.I)
LOCATION_CONTROL = re.compile(r'\b(?:change|switch|set|update|select|choose|detect)\s+' + LOCATION
                              + r'|\b(?:city|location)\s+(?:selector|picker|dropdown|switcher|menu|button)\b', re.I)
RIDE_ROUTE_FIELD = re.compile(r'\b(?:pick[- ]?up|drop[- ]?off|destination)\b', re.I)
DIRECTORY_CITY = re.compile(r'^/(?:(?:dining|city)/([^/]+)|([^/]+)/restaurants(?:/|$))', re.I)
LOCATION_BLOCK = 'You asked to keep the current location. Use a restaurant or option already visible here, or ask the customer how to proceed.'
DEVICE_LOCATION = re.compile(r'\b(?:(?:use|get|share|find)\s+(?:(?:my|your|device|current|precise|live)\s+)+location|(?:auto[- ]?)?detect\s+(?:(?:my|your|current)\s+)*location|allow\s+(?:access to\s+)?(?:(?:my|your|current)\s+)*location|enable location|(?:use|enable) gps|locate me)\b', re.I)
GPS_HANDOFF = 'You can choose whether to share your device location on the partner tab. Click its location button and answer Chrome there, or select a city manually. Then resume Saathi.'
RESTAURANT_SEARCH = """For restaurant name searches, check the partner's active search location in its header or picker. The dining directory URL and visible listings can be for one city while its search uses another.
Use the city or locality the caller requested first, including Gurugram/Gurgaon within Delhi NCR. Preserve an explicit instruction to keep the current location. If the active search location is missing or different, use the site's manual city/area picker, enter the requested place, select its matching suggestion and verify the displayed selection before searching for the venue. Use a named locality ahead of the wider region. If the desired place is unclear, ask the caller.
Device location is optional. Prefer manual city selection. If the caller wants GPS or the site requires device permission, use ask_user with kind takeover so they choose in Chrome.
Search the full venue name and check both the name and the branch/area on the results. Similar spellings and suggestions from a different city are not a match. If results are empty, verify the selected location, query and loading state before reporting it. Use ask_user with kind choice to show the actual matching branch(es) or to ask which spelling, area or nearby alternative to try. Never describe a search as a booking."""
HOME_SERVICES = """Use Urban Company's visible customer catalogue. Match the problem to the service, e.g. tap repair, an electrical consultation, or bathroom cleaning. Open a category or service card to see its options. For a browsing request, show matching options and their displayed prices or 'starts at' estimates with ask_user(kind=choice), then wait. Do not add anything to the cart for a browsing request.
The opening catalogue covers the service city or its region. Browse the visible categories and offers there. Never change the delivery location, type a city into the address picker, or pick a suggested landmark. Gurugram University is not the city of Gurugram. If you need a location to continue, ask the customer to choose it in the partner tab with ask_user(kind=takeover). Until then describe public prices as catalogue estimates. The site's default street is not the customer's home. Never invent an address, an available slot or a price. Never ask for a street address, flat number or phone in chat or voice.
For a booking, clarify the service and options using the page. Review the selected service, quantity, visit time and displayed charges with ready_to_confirm before the final action. A cart, address selection, consultation estimate or available slot does not confirm a visit."""
LOOKUP = re.compile(r'\b(?:search|look up|look for|find|show|list|check|inspect|browse|explore)\b', re.I)
TRANSACTION = re.compile(r'\b(?:book|reserve|confirm|pay|checkout|order)\b', re.I)
HOME_ACTION = r'(?:\b(?:book(?:ing)?|schedule|hire|arrange|reserve|order)\b|बुक(?:िंग)?|முன்பதிவு|புக்)'
HOME_BROWSE_ONLY = re.compile(r"\b(?:do not|don['’]t|never|without|stop before|before (?:I|we)|how (?:can I|to))\b[^.!?\n]{0,40}" + HOME_ACTION
                              + r'|' + HOME_ACTION + r'\s*(?:(?:karna?|panna|karni)\s+)?(?:mat\b|nahi\w*\b|vend\w*\b|मत|नहीं|नही|வேண்டாம்|செய்யாத|பண்ணாத)'
                              + r'|(?:முன்பதிவு|புக்)\s*(?:செய்ய|பண்ண)\s*வேண்டாம்|\b(?:browse only|just (?:browse|show)|prices? only|sirf (?:daam|price))\b|सिर्फ.{0,12}(?:दाम|कीमत)', re.I)
HOME_BOOK = re.compile(r"(?:^|\b(?:please|to|and|then|now|can you|could you)\s+)(?:book|schedule|hire|arrange|reserve|order)\b"
                       r"|\b(?:book\s+(?:karo|kijiye|kar do|karna|pannu\w*)|bula (?:do|dijiye))\b|बुक\s*कर|बुला\s*(?:दो|दीजिए)|(?:புக்|முன்பதிவு)\s*(?:செய்|செய்ய|பண்)", re.I)
HOME_REGION = re.compile(r'(?P<ncr>Gurugram|Gurgaon|Delhi(?: NCR)?|Noida|Connaught Place|गुरुग्राम|गुड़गांव|दिल्ली|नोएडा|குருகிராம்|டெல்லி)'
                         r'|Bengaluru|Bangalore|Indiranagar|Koramangala|HSR Layout|बेंगलुरु|बैंगलोर|பெங்களூரு|பெங்களூர்', re.I)
GURUGRAM = re.compile(r'Gurugram|Gurgaon|गुरुग्राम|गुड़गांव|குருகிராம்', re.I)
HOME_CATEGORIES = {
    'electricians': re.compile(r'electric|\b(?:fan|socket|switch|wiring)\b|बिजली|इलेक्ट्रिशियन|மின்சார|எலக்ட்ரி', re.I),
    'plumbers': re.compile(r'plumb|\b(?:tap|drain|faucet|pipe|nal)\b|नल|प्लंब|குழாய்|பிளம்ப', re.I),
    'ac-service-repair': re.compile(r'\ba/?c\b|air condition|एसी|ஏसी|ஏசி', re.I),
    'professional-home-cleaning': re.compile(r'clean|safai|सफाई|सफ़ाई|சுத்தம்', re.I),
}
CLEANING_ROOMS = {
    'professional-bathroom-cleaning': re.compile(r'bathroom|washroom|toilet|बाथरूम|குளியலறை', re.I),
    'professional-kitchen-cleaning': re.compile(r'kitchen|रसोई|கிச்சன்|சமையலறை', re.I),
    'professional-sofa-cleaning': re.compile(r'sofa|couch|carpet|सोफ़ा|सोफा|சோபா', re.I),
}
HOME_CART_PATH = re.compile(r'(?:^|[/_-])(?:cart|basket|checkout)(?:$|[/_-])', re.I)
HOME_CART_LABEL = re.compile(r'\b(?:cart|basket|checkout)\b|(?:^|\n)\s*(?:add(?:\s+item)?|[+＋])\s*(?:$|[\n+₹]|to\b)', re.I)
UC_PRICE_MENTION = re.compile(r'₹|\b(?:inr|rs\.?|rupees?|prices?|costs?|priced|starts? at|starting at|hundred|thousand)\b|\d{2,}|रुप[यए]|ரூபா', re.I)
UC_SERVICE_RATING = re.compile(r'[0-5](?:\.\d+)?\s*\([\d.,]+\s*[KML]?\s+reviews?\)', re.I)
UC_SERVICE_PRICE = re.compile(r'(?:starts at\s+)?₹\s*\d[\d,]*(?:\.\d{1,2})?', re.I)
HOME_LOCATION_BLOCK = 'Browse the public catalogue at its current city or regional scope. Only the customer can select a delivery location. If an exact location is needed, offer private takeover.'


def home_start_area(task: str, area: str) -> str:
    original = task.partition('\n\nLive summary:')[0]
    # The latest named service area can correct the Studio default or an earlier turn.
    places = list(HOME_REGION.finditer(original))
    if places:
        place = places[-1]
        if GURUGRAM.fullmatch(place[0]):
            return 'Gurugram'
        if place[0] == 'नोएडा':
            return 'Noida'
        for locality in rules.AREAS:
            if place[0].casefold() == locality.casefold():
                return locality
        return 'Delhi NCR' if place['ncr'] else 'Bengaluru'
    return area


def home_catalogues(site: Site, area: str) -> dict[str, str]:
    # Published public city/category routes. Bathroom and kitchen use their verified regional pages.
    region = site.start_for(area)
    city_suffix = '-gurgaon' if area == 'Gurugram' else ''
    urls = {category: f'{region}-{category}{city_suffix}' for category in HOME_CATEGORIES}
    for category in CLEANING_ROOMS:
        suffix = city_suffix if category == 'professional-sofa-cleaning' else ''
        urls[category] = f'{region}-{category}{suffix}'
    return urls


def home_catalogue_for(task: str, catalogues: dict[str, str], fallback: str) -> str:
    original = task.partition('\n\nLive summary:')[0]
    categories = [category for category, pattern in HOME_CATEGORIES.items() if pattern.search(original)]
    if len(categories) != 1:
        return fallback
    category = categories[0]
    if category == 'professional-home-cleaning':
        rooms = [key for key, pattern in CLEANING_ROOMS.items() if pattern.search(original)]
        if len(rooms) > 1:
            return fallback
        if rooms:
            category = rooms[0]
    return catalogues[category]


def catalogue_price_question(text: str, task: str, suggestion: str) -> str:
    """Build options from UC service cards. A free-form model price never enters the result."""
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    options: dict[str, str] = {}
    for name, rating, price in zip(lines, lines[1:], lines[2:]):
        if len(name) <= 100 and UC_SERVICE_RATING.fullmatch(rating) and UC_SERVICE_PRICE.fullmatch(price):
            options.setdefault(name, price)
    if not options:
        return 'Which service on the Urban Company page would you like to inspect? I could not verify a catalogue price for it.'

    context = set(re.findall(r'\w+', (task + ' ' + suggestion).casefold()))
    def relevance(name: str) -> tuple[bool, int, int]:
        words = set(re.findall(r'\w+', name.casefold()))
        return (name.casefold() in suggestion.casefold(), len(context & words), -len(words - context))
    selected = sorted(options, key=relevance, reverse=True)[:2]
    offers = [f'{name} ({options[name]})' for name in selected]
    choice = ' or '.join(offers)
    return f'Urban Company lists {choice}. Which would you like to inspect?' if len(offers) > 1 else f'Urban Company lists {choice}. Would you like to inspect it?'


class Run:
    """One task: the Computer Use loop, the customer's answers and the guard rails."""

    def __init__(self, agents: Agents, emit: Emit, site: Site, task: str, page: Any, control: Control | None = None, area: str = ''):
        self.agents, self.emit, self.site, self.task, self.page = agents, emit, site, task, page
        self.system = SYSTEM.format(site=site.name)
        if site.real and site.kind in ('table', 'home'):
            self.system += '\n' + (HOME_SERVICES if site.kind == 'home' else RESTAURANT_SEARCH)
            if site.kind == 'home':
                catalogue_area = home_start_area(task, area)
                base = REAL['urbancompany']
                region = base.start_for(catalogue_area)
                regional_catalogues = home_catalogues(base, 'Delhi NCR') if catalogue_area == 'Gurugram' else {}
                self.home_public_paths = {urlsplit(url).path for url in [region, *regional_catalogues.values(), *home_catalogues(base, catalogue_area).values()]}
                self.system += f' Public catalogue URL: {site.start_for(catalogue_area)}. A /delhi-ncr catalogue without the -gurgaon suffix covers the wider Delhi NCR region.'
            elif area in rules.AREAS:
                self.system += f' Studio area: {area}, {rules.region(area)}. Use it as the manual search location only if the caller gave no other place.'
        self.history: list[Any] = []
        self.control = control = control or Control()
        self.answers, self.stop = control.answers, control.stop
        self.instructions = control.instructions
        self.approved = False
        self.booking: dict[str, Any] = {}
        self.phone = ''
        self.model: str | None = None
        self.last_click: tuple[float, float, bool] | None = None
        self.missed_input: tuple[str, str] | None = None
        self.search_attempts: dict[str, tuple[tuple[str, str], int]] = {}
        self.customer_choices: list[str] = []
        self.final_controls: set[tuple[str, str]] = set()
        original = task.partition('\n\nLive summary:')[0]
        # Keep "find a table and book it" on the usual confirmation path.
        requested = re.sub(r"\b(?:do not|don't|don’t|never|without)\s+(?:book(?:ing)?|reserv(?:e|ing)|pay(?:ing)?)\b", '', original, flags=re.I)
        self.lookup = bool(site.real and (site.kind == 'home' or (site.kind == 'table' and LOOKUP.search(original) and not TRANSACTION.search(requested))))
        self.keep_location = False
        for words in original.splitlines():
            self.customer_instruction(words)
        self.handed_back = False
        self.opening_references: set[str] = set()
        if getattr(page, 'remote', False):
            page.check_control = self.check_control
        with contextlib.suppress(Exception):
            page.context.on('page', self.adopt)

    def adopt(self, page: Any) -> None:
        """Follows a partner page that opens in a new tab, as a person would."""
        async def follow() -> None:
            with contextlib.suppress(Exception):
                await page.wait_for_load_state('domcontentloaded', timeout=15000)
                if self.site.allows(page.url):
                    self.page = page
                    await page.bring_to_front()
        with contextlib.suppress(RuntimeError):
            asyncio.get_running_loop().create_task(follow())

    def reference(self, said: str, text: str) -> str | None:
        if self.site.real:
            path = urlsplit(getattr(self.page, 'url', '')).path
            headings = [line.strip() for line in text.splitlines() if line.strip()][:3]
            if HISTORY_PATH.search(path) or any(HISTORY_HEADING.fullmatch(line) for line in headings):
                return None
            if UNCONFIRMED.search(text) or not CONFIRMED.search(text):
                return None
            references = self.page_references(text)
            return next(iter(references)) if len(references) == 1 and references.isdisjoint(self.opening_references) else None
        found = REFERENCE.search(said) or REFERENCE.search(text)
        return found.group(0) if found else None

    @staticmethod
    def page_references(text: str) -> set[str]:
        return {m.group(1) for m in REAL_REFERENCE.finditer(text) if re.search(r'\d', m.group(1))}

    async def send(self, event: dict[str, Any]) -> None:
        with contextlib.suppress(*GONE):
            await self.emit(event)

    async def snapshot(self) -> bytes:
        # Computer Use requires PNG screenshots in function responses.
        self.check_control()
        image = await self.page.screenshot(type='png', style=HIDE)
        self.check_control()
        if not getattr(self.page, 'split', False):
            await self.send({'type': 'frame', 'image': f'data:image/png;base64,{base64.b64encode(image).decode()}', 'url': self.page.url})
        return image

    async def stream(self) -> None:
        """Keeps the customer's live view moving between model steps and follows new tabs; these frames never go to Gemini."""
        if getattr(self.page, 'remote', False):
            return  # The helper streams its tab straight to the Studio page.
        last = b''
        while True:
            await asyncio.sleep(FRAME_SECONDS)
            if self.page.is_closed():
                self.page = next((p for p in reversed(self.page.context.pages) if not p.is_closed()), self.page)
                if self.page.is_closed():
                    return
            page = self.page
            with contextlib.suppress(Exception):
                image = await page.screenshot(type='jpeg', quality=60, style=HIDE, animations='allow', caret='initial', timeout=3000)
                if image != last:
                    last = image
                    await self.send({'type': 'frame', 'image': f'data:image/jpeg;base64,{base64.b64encode(image).decode()}', 'url': page.url})

    def check_control(self) -> None:
        if self.stop.is_set():
            raise Stopped('Stopped. Nothing more was clicked.')
        if self.control.pause.is_set():
            raise HandoffRequested('You asked to take control of the partner tab.')

    async def answer(self, kind: str) -> str:
        deadline = time.monotonic() + ANSWER_SECONDS
        while True:
            get = asyncio.create_task(self.answers.get())
            tasks = [get, asyncio.create_task(self.stop.wait())]
            if not self.control.private:
                tasks.append(asyncio.create_task(self.control.pause.wait()))
            try:
                done, _ = await asyncio.wait(tasks, timeout=max(0.0, deadline - time.monotonic()), return_when=asyncio.FIRST_COMPLETED)
            finally:
                for task in tasks:
                    if not task.done():
                        task.cancel()
            self.check_control()
            if get not in done:
                if self.control.private:
                    raise Stopped('The handoff timed out. The partner tab is still yours to finish privately.')
                raise Stopped('No answer came, so the agent stopped. Nothing more was clicked.')
            message = get.result()
            if message.get('kind') == kind:
                return str(message.get('value', ''))[:200]

    def trim(self) -> None:
        """Drops all but the latest screenshots from the history; the model only needs the recent screens."""
        seen = 0
        for content in reversed(self.history):
            for part in content.parts or []:
                response = part.function_response
                if response and response.parts:
                    seen += 1
                    if seen > KEEP_SCREENSHOTS:
                        response.parts = None
                elif part.inline_data:
                    seen += 1
                    if seen > KEEP_SCREENSHOTS:
                        part.inline_data, part.text = None, '(older screenshot removed)'

    async def ask_model(self, parts: list[Any]) -> Any:
        from google.genai import types
        self.history.append(types.Content(role='user', parts=parts))
        self.trim()
        config = model_config(self.system)
        order = ([self.model] if self.model else []) + [m for m in self.agents.models if m != self.model]
        if not order:
            raise Stopped('No website AI model is configured. Nothing more was clicked.')
        deadline = time.monotonic() + DECISION_SECONDS
        previous = None
        issue = 'timeout'
        for attempt in range(MAX_MODEL_ATTEMPTS):
            model = order[attempt % len(order)]
            if attempt >= len(order):
                await asyncio.sleep(min(2, max(0, deadline - time.monotonic())))
            started = time.monotonic()
            if started >= deadline:
                break
            try:
                response = await asyncio.wait_for(self.agents.client().aio.models.generate_content(model=model, contents=self.history, config=config), min(MODEL_SECONDS, deadline - started))
                content = response.candidates[0].content if response.candidates else None
            except Exception as error:
                category = model_issue(error)
                if category is None:
                    if getattr(error, 'code', None) in (400, 401, 403, 404):
                        log.error('Website inference refused model=%s code=%s', model, error.code)
                        raise Stopped('The website AI could not accept this request. Nothing more was clicked.') from None
                    raise
                issue = category
            else:
                if content is not None and content.parts:
                    self.model = model
                    self.history.append(content)
                    return content
                issue = 'empty_response'
            log.warning('Website inference model=%s issue=%s attempt=%d elapsed_ms=%d', model, issue, attempt + 1, (time.monotonic() - started) * 1000)
            if attempt + 1 < MAX_MODEL_ATTEMPTS and time.monotonic() < deadline and issue != previous:
                await self.send({'type': 'status', 'text': f'{MODEL_ISSUES[issue]} Retrying the same step.'})
                previous = issue
        if self.site.real and getattr(self.page, 'remote', False):
            raise HandoffRequested(f'{MODEL_ISSUES[issue]} You can continue in the partner tab or choose Resume Saathi to try again.')
        raise Stopped(f'{MODEL_ISSUES[issue]} The website agent stopped. Nothing more was clicked.')

    async def decision(self, parts: list[Any]) -> Any:
        if not getattr(self.page, 'remote', False):
            return await self.ask_model(parts)
        self.check_control()
        model = asyncio.create_task(self.ask_model(parts))
        pause = asyncio.create_task(self.control.pause.wait())
        try:
            await asyncio.wait((model, pause), return_when=asyncio.FIRST_COMPLETED)
            self.check_control()
            return model.result()
        finally:
            for task in (model, pause):
                task.cancel()
            await asyncio.gather(model, pause, return_exceptions=True)

    async def handoff(self, reason: str) -> None:
        self.control.private = True
        self.control.awaiting_resume = False
        self.control.pause.clear()
        self.approved = False
        self.last_click = self.missed_input = None
        self.search_attempts.clear()
        while not self.answers.empty():
            self.answers.get_nowait()
        await self.page.do('pause')
        while True:
            self.control.awaiting_resume = True
            await self.send({'type': 'ask', 'kind': 'takeover', 'reason': reason})
            if await self.answer('takeover') != 'resume':
                continue
            try:
                await self.page.do('resume')
            except (RuntimeError, HandoffRequested) as error:
                reason = str(error)
                while not self.answers.empty():
                    self.answers.get_nowait()
                continue
            self.control.private = False
            self.handed_back = True
            await self.send({'type': 'status', 'owner': 'agent', 'text': 'You returned control. Saathi is checking the current partner page.'})
            return

    async def run(self) -> None:
        note = f'{self.site.name} is already open. Work from the current screen; do not reopen the homepage.'
        while True:
            try:
                await self.drive(note)
                return
            except HandoffRequested as request:
                await self.handoff(str(request))
                # Coordinates, batched actions and approvals from before the customer took over
                # are invalid. Replan on a fresh screenshot while retaining customer choices.
                self.history.clear()
                note = (f'The customer returned the same {self.site.name} tab to you. Inspect the CURRENT page. '
                        'The customer may have changed details, paid, or booked. If a receipt is visible, read its reference and finish immediately. '
                        'Never repeat a payment or booking. If the outcome is uncertain, ask the customer. '
                        f'Previous choices: {self.customer_choices[-12:]}. Previous review (verify any changes): {self.booking}.')
                self.booking = {}

    async def drive(self, note: str) -> None:
        from google.genai import types
        if self.site.real and getattr(self.page, 'remote', False):
            text = await self.page.evaluate(TEXT)
            self.check_control()
            if not self.handed_back:
                self.opening_references = self.page_references(text)
            elif reference := self.reference('', text):
                await self.finish('', reference)
                return
        image = await self.snapshot()
        content = await self.decision([types.Part(text=f'Task from the customer: {self.task}\n{note}'), types.Part.from_bytes(data=image, mime_type='image/png')])
        search_rechecked = False
        for _ in range(MAX_STEPS):
            self.check_control()
            calls = [part.function_call for part in content.parts or [] if part.function_call]
            if not calls:
                said = ' '.join(part.text for part in content.parts or [] if part.text and not part.thought)
                text = await self.page.evaluate(TEXT)
                self.check_control()
                can_confirm = not self.site.real or self.handed_back or bool(self.final_controls)
                reference = self.reference(said, text) if can_confirm else None
                browsing_home = self.site.kind == 'home' and not reference and not self.final_controls
                if self.lookup and (not can_confirm or browsing_home) and not self.booking and not self.approved:
                    if self.customer_choices:
                        subject = 'service' if self.site.kind == 'home' else 'restaurant'
                        await self.send({'type': 'done', 'summary': f'Finished the {subject} search on {self.site.name}.', 'url': self.page.url, 'browsed': True})
                        return
                    # Surface a verified search result on both voice and typed runs.
                    if search_rechecked:
                        reason = (f'I could not verify a matching service on {self.site.name}. Which service or locality would you like me to try?' if self.site.kind == 'home' else
                                  f'I could not verify a matching restaurant on {self.site.name}. Which restaurant name or area would you like me to try?')
                        answer = await self.ask_user('choice', reason)
                        prompt = answer['result']
                    elif self.site.kind == 'home':
                        prompt = ('Inspect the service catalogue for the requested category and region. Show the matching services with their visible prices using ask_user with kind choice. '
                                  'If availability depends on a precise address or time, say so. Never add to cart while browsing.')
                    else:
                        prompt = ('Recheck the active search city and the visible search results. Use the manual location picker if needed. '
                                  'Show the matching venue and branch to the customer using ask_user with kind choice. If there is no verified match, ask what to try next.')
                    search_rechecked = True
                    image = await self.snapshot()
                    content = await self.decision([types.Part(text=prompt), types.Part.from_bytes(data=image, mime_type='image/png')])
                    continue
                await self.finish(said, reference)
                return
            outcomes = [(call, await self.act(call.name, dict(call.args or {}))) for call in calls]
            image = await self.snapshot()
            for instruction in self.instructions:
                self.customer_instruction(instruction)
            said, self.instructions[:] = '; '.join(self.instructions), []
            if said:
                self.customer_choices.append(said)
                await self.send({'type': 'status', 'text': f'You said: {said}'})
            content = await self.decision([types.Part(function_response=types.FunctionResponse(
                id=call.id, name=call.name, response={'url': self.page.url, **outcome, **({'customer_says': said} if said and index == 0 else {})},
                parts=[types.FunctionResponsePart(inline_data=types.FunctionResponseBlob(mime_type='image/png', data=image))]))
                for index, (call, outcome) in enumerate(outcomes)])
        raise Stopped('The agent took too many steps and stopped. Nothing more was clicked.')

    async def finish(self, said: str, reference: str | None) -> None:
        summary = said.strip() or 'Finished.'
        if self.site.real:
            summary = (f'{self.site.name} shows booking reference {reference}.' if reference else
                       f'I could not verify a booking reference on {self.site.name}. Check your bookings on the partner site.')
        await self.send({'type': 'done', 'summary': summary, 'url': self.page.url, 'reference': reference,
                         'booking': self.booking, 'handed_back': self.handed_back})

    async def act(self, name: str, args: dict[str, Any]) -> dict[str, Any]:
        self.check_control()
        intent = str(args.pop('intent', '') or '')
        decision = args.pop('safety_decision', None)
        if name == 'ask_user':
            return await self.ask_user(str(args.get('kind', 'takeover')), str(args.get('reason', '')))
        if name == 'ready_to_confirm':
            return await self.ready(str(args.get('summary', '')), {key: args[key] for key in ('venue', 'when', 'guests', 'from_place', 'to_place', 'price') if args.get(key)})
        point = {'x': args['x'], 'y': args['y']} if isinstance(args.get('x'), (int, float)) and isinstance(args.get('y'), (int, float)) else {}
        extra: dict[str, Any] = {}
        if isinstance(decision, dict) and decision.get('decision') == 'require_confirmation':
            # The customer's booking approval already covers the one final click it unlocks.
            if not self.approved:
                await self.check(intent or str(decision.get('explanation') or name))
            extra['safety_acknowledgement'] = True
        try:
            await self.do(name, args, intent)
        except HandoffRequested:
            raise
        except InputNotChanged as error:
            key = (self.page.url, str(args.get('text', '')).strip().casefold())
            await self.send({'type': 'status', 'text': str(error)})
            if self.missed_input == key or isinstance(error, SearchStalled):
                self.missed_input = None
                self.search_attempts.clear()
                return await self.ask_user('takeover', f'I could not move past this field on {self.site.name}. You can take over here. Nothing more will be clicked while I wait.')
            self.missed_input = key
            return {'error': f'{error} Do not repeat the same click and type. Use a visible result, another search control or the location selector if the site requires it.'}
        except Blocked as error:
            await self.send({'type': 'blocked', 'text': str(error)})
            return {'error': str(error)}
        except Exception as error:
            await self.send({'type': 'status', 'text': f'The website did not complete the {name} step.'})
            return {'error': f'{name} failed: {str(error)[:200]}'}
        if name == 'type':
            self.missed_input = None
            self.search_attempts.pop('click', None)
        if self.site.kind == 'home' and self.lookup and UC_PRICE_MENTION.search(intent):
            intent = 'Inspect the service catalogue'
        await self.send({'type': 'step', 'action': name, 'intent': intent or name, **point})
        return extra

    def location_instruction(self, words: str) -> None:
        if self.site.real and KEEP_LOCATION.search(words):
            self.keep_location = True
        elif ALLOW_LOCATION.search(words):
            self.keep_location = False

    def customer_instruction(self, words: str) -> None:
        self.location_instruction(words)
        if self.site.kind != 'home':
            return
        if HOME_BROWSE_ONLY.search(words):
            self.lookup, self.approved, self.booking = True, False, {}
        elif HOME_BOOK.search(words.strip()):
            self.lookup = False

    def changing_location(self, text: str) -> bool:
        if not self.keep_location or (self.site.kind == 'cab' and RIDE_ROUTE_FIELD.search(text)):
            return False
        if re.match(r'^\s*(?:(?:click|tap|press)\s+(?:the\s+)?)?(?:close|cancel|dismiss|escape)\b', text, re.I):
            return False
        return bool(LOCATION_CONTROL.search(text))

    async def guard(self, x: float | None, y: float | None, typing: bool = False, single_submit: bool = True, escape: bool = False) -> dict[str, Any] | None:
        info = await self.page.evaluate(PROBE, [x, y, self.site.final])
        if not info:
            return None
        if self.site.real:
            label = info.get('text', '').strip()
            link_path = str(info.get('linkPath') or '').rstrip('/')
            if self.site.kind == 'home' and self.lookup and (info.get('final') or info.get('payment') or info.get('cartControl') or HOME_CART_PATH.search(link_path) or HOME_CART_LABEL.search(label)):
                raise Blocked('The customer asked to browse services. Show the visible service options and prices without adding to the cart or booking.')
            if info.get('payment') or (info.get('final') and re.search(r'\b(pay|payment|checkout|upi)\b', info['text'], re.I)):
                raise HandoffRequested('Review the payment and complete it yourself in the partner tab.')
            if info.get('credential'):
                raise HandoffRequested('Complete sign-in privately in the partner tab.')
            if self.site.kind == 'home' and not escape:
                if info.get('locationField') or label.lower() in ('city', 'location', 'select location', 'change location') or LOCATION_CONTROL.search(label):
                    if self.lookup:
                        raise Blocked(HOME_LOCATION_BLOCK)
                    raise HandoffRequested('Choose the delivery location privately in the Urban Company tab, then resume Saathi.')
                if self.lookup and link_path.startswith(('/delhi-ncr', '/bangalore')) and link_path not in self.home_public_paths:
                    raise Blocked(HOME_LOCATION_BLOCK)
            if not escape and (self.changing_location(label) or (self.keep_location and self.site.kind in ('table', 'home') and (info.get('locationField') or label.lower() in ('city', 'location')))):
                raise Blocked(LOCATION_BLOCK)
            if not escape and (info.get('deviceLocation') or DEVICE_LOCATION.match(label)):
                raise HandoffRequested(GPS_HANDOFF)
        if typing and info['credential']:
            raise Blocked('This is a sign-in field. Call ask_user so the customer types it themselves.')
        if not typing and info['final']:
            if not single_submit:
                raise Blocked('A booking control requires one left click.')
            if not self.approved:
                raise Blocked(f'"{info["text"]}" books, orders or pays. Call ready_to_confirm and wait for the customer to approve.')
            self.approved = False
            if self.site.real:
                control = (self.page.url, info['text'].strip().casefold())
                if control in self.final_controls:
                    raise Blocked('That booking control was already submitted. Check the existing booking for its reference.')
                self.final_controls.add(control)
        return info

    async def do(self, name: str, args: dict[str, Any], intent: str = '') -> None:
        page = self.page
        if name in ('click', 'double_click', 'triple_click', 'right_click', 'middle_click', 'type', 'press_key', 'hotkey', 'navigate'):
            if self.changing_location(intent):
                raise Blocked(LOCATION_BLOCK)
            if self.site.real and DEVICE_LOCATION.match(re.sub(r'^(?:click|tap|press)\s+(?:on\s+)?(?:the\s+)?[“"\']?', '', intent, flags=re.I)):
                raise HandoffRequested(GPS_HANDOFF)
        x = args['x'] / 1000 * WIDTH if isinstance(args.get('x'), (int, float)) else None
        y = args['y'] / 1000 * HEIGHT if isinstance(args.get('y'), (int, float)) else None
        clicked, self.last_click = self.last_click, None
        if name in ('click', 'double_click', 'triple_click', 'right_click', 'middle_click'):
            if x is None or y is None:
                raise Blocked('A click needs x and y.')
            target = await self.guard(x, y, single_submit=name == 'click')
            self.check_control()
            if name == 'click' and self.is_search(target):
                self.count_search('click', str(target.get('text', '')) if target else '')
            button = {'right_click': 'right', 'middle_click': 'middle'}.get(name, 'left')
            await page.mouse.click(x, y, button=button, click_count={'double_click': 2, 'triple_click': 3}.get(name, 1))
            if name == 'click':
                self.last_click = (x, y, self.is_search(target))
        elif name == 'type':
            query = str(args.get('text', ''))[:500]
            search = False
            remote_search = False
            if x is not None and y is not None:
                info = await self.guard(x, y, typing=True)
                just_clicked = clicked is not None and abs(clicked[0] - x) < 60 and abs(clicked[1] - y) < 60
                search = self.is_search(info) or bool(just_clicked and clicked and clicked[2])
                if info and info.get('final'):
                    raise Blocked('That is a booking or payment control, not a text field.')
                here = bool(info and info.get('here'))
                # A launcher may open a different venue field. An actual input should
                # receive its own click, especially the city field beside a venue field.
                # Older helpers already expose search=True only for an editable search input.
                targeted_field = bool(info and (info.get('locationField') or info.get('search')))
                remote_search = search and not targeted_field and not here and getattr(page, 'remote', False)
                recovered = remote_search and await page.focus_search()
                if not here and not recovered and (targeted_field or not (just_clicked and (search or await page.evaluate(FOCUSED)))):
                    await page.mouse.click(x, y)
                    await asyncio.sleep(0.35)
            focused = (recovered or await page.focus_search()) if remote_search else await page.evaluate(FOCUSED)
            field = await self.guard(None, None, typing=True)
            if not focused:
                raise InputNotChanged('Text was not entered: the website did not open an editable field.')
            search = not (field and field.get('locationField')) and (search or self.is_search(field))
            if search:
                self.count_search('type', query)
            verify = search and 0 < len(query.strip()) <= 80
            if verify and field and field.get('text') == query.strip():
                raise InputNotChanged('The search text is already in the field. Check the suggestions or results instead of typing it again.')
            await page.keyboard.press('ControlOrMeta+A')
            await page.keyboard.press('Backspace')
            await page.keyboard.type(query, delay=0 if search else 40)
            if verify:
                field = await self.guard(None, None, typing=True)
                if not field or field.get('text') != query.strip():
                    raise InputNotChanged('The website did not keep the search text. Check whether it needs a location or a different search control.')
            if args.get('press_enter'):
                await self.guard(None, None)
                await page.keyboard.press('Enter')
        elif name in ('press_key', 'hotkey'):
            keys = args.get('keys') if name == 'hotkey' else [args.get('key', '')]
            combo = '+'.join(KEYS.get(str(key).lower(), str(key)) for key in keys or [])
            if combo in ('Enter', 'Space'):
                await self.guard(None, None)
            elif self.site.real:
                await self.guard(None, None, typing=True, escape=combo == 'Escape')
            self.check_control()
            await page.keyboard.press(combo)
        elif name == 'scroll':
            amount = int(args.get('magnitude_in_pixels') or 300)
            dx, dy = {'up': (0, -amount), 'down': (0, amount), 'left': (-amount, 0), 'right': (amount, 0)}.get(str(args.get('direction', 'down')), (0, amount))
            if x is not None and y is not None:
                await page.mouse.move(x, y)
            await page.mouse.wheel(dx, dy)
        elif name == 'navigate':
            url = str(args.get('url', '')).strip()
            if url and '://' not in url and url != 'about:blank':
                url = f'https://{url}'
            if not self.site.allows(url):
                raise Blocked(f'Only {self.site.name} can be opened.')
            if self.site.kind == 'home' and self.lookup:
                target = urlsplit(url)
                if target.path.rstrip('/') not in self.home_public_paths or target.query:
                    raise Blocked(HOME_LOCATION_BLOCK)
            if self.keep_location and self.site.kind == 'table':
                current = DIRECTORY_CITY.match(urlsplit(page.url).path)
                destination = DIRECTORY_CITY.match(urlsplit(url).path)
                if destination and (not current or current.groups() != destination.groups()):
                    raise Blocked(LOCATION_BLOCK)
            await page.goto(url, wait_until='domcontentloaded')
        elif name == 'go_back':
            await page.go_back()
        elif name == 'go_forward':
            await page.go_forward()
        elif name == 'wait':
            await asyncio.sleep(min(5.0, float(args.get('seconds') or 1)))
        elif name == 'move' and x is not None and y is not None:
            await page.mouse.move(x, y)
        elif name not in ('take_screenshot', 'move'):
            raise Blocked(f'The action {name} is not supported here.')
        with contextlib.suppress(Exception):
            await page.wait_for_load_state('domcontentloaded', timeout=5000)
        if not getattr(page, 'remote', False):
            await asyncio.sleep(0.4)

    @staticmethod
    def is_search(target: dict[str, Any] | None) -> bool:
        return bool(target and (target.get('search') or re.search(r'\bsearch\b', str(target.get('text', '')), re.I)))

    def count_search(self, action: str, value: str) -> None:
        key = (self.page.url, value.strip().casefold())
        previous, count = self.search_attempts.get(action, (key, 0))
        count = count + 1 if previous == key else 1
        self.search_attempts[action] = (key, count)
        if count > 2:
            raise SearchStalled('The same search has not moved forward. I have paused instead of repeating it.')

    async def ask_user(self, kind: str, reason: str) -> dict[str, Any]:
        if kind == 'choice':
            presented = ''
            if self.site.kind == 'home' and self.lookup and UC_PRICE_MENTION.search(reason):
                path = urlsplit(getattr(self.page, 'url', '')).path.rstrip('/')
                text = await self.page.evaluate(TEXT) if path in self.home_public_paths else ''
                self.check_control()
                reason = catalogue_price_question(text, self.task.partition('\n\nLive summary:')[0], reason)
                presented = f'Options shown to the customer: {reason}\n'
            await self.send({'type': 'ask', 'kind': 'choice', 'reason': reason})
            choice = await self.answer('choice')
            self.customer_choices.append(presented + choice)
            self.customer_instruction(choice)
            return {'result': f'{presented}The customer says: {choice}'}
        if self.site.real and getattr(self.page, 'remote', False):
            raise HandoffRequested(reason or 'Complete this private step in the partner tab.')
        if kind not in ('phone', 'otp'):
            await self.send({'type': 'ask', 'kind': 'takeover', 'reason': reason})
            return {'result': f'The customer says: {await self.answer("takeover")}'}
        sms = dineout.latest_sms(self.phone) if kind == 'otp' and self.site.key == 'dineout' and self.phone else None
        await self.send({'type': 'ask', 'kind': kind, 'reason': reason, **({'sms': sms} if sms else {})})
        value = re.sub(r'\D', '', await self.answer(kind))
        if kind == 'phone':
            value = value[-10:]
            if len(value) != 10:
                return {'error': 'The customer did not give a valid 10-digit mobile number. Ask again.'}
            self.phone = value
        elif not 4 <= len(value) <= 8:
            return {'error': 'The customer did not give a valid OTP. Ask again.'}
        if not await self.fill(kind, value):
            return {'error': f'No {kind} field was found. Click the field first, then call ask_user again.'}
        await self.send({'type': 'status', 'text': 'Mobile number entered by you' if kind == 'phone' else 'OTP entered by you'})
        label = 'mobile number' if kind == 'phone' else 'OTP'
        return {'result': f'The customer typed their {label} into the field. Continue, for example by pressing the button that sends or verifies it.'}

    async def fill(self, kind: str, value: str) -> bool:
        focused = await self.page.evaluate(FOCUSED)
        if focused:
            await self.page.keyboard.press('ControlOrMeta+A')
            await self.page.keyboard.press('Backspace')
            await self.page.keyboard.type(value, delay=30)
            return True
        field = self.page.locator(FIELDS[kind]).first
        if not await field.count():
            return False
        await field.fill(value)
        return True

    async def check(self, step: str) -> None:
        """Gemini's own safety check on an ordinary step; this approval never unlocks a final booking click."""
        await self.send({'type': 'ask', 'kind': 'check', 'summary': f'Gemini wants your OK before this step: {step}'})
        if (await self.answer('check')).lower() not in ('yes', 'haan', 'approve'):
            raise Stopped('You said no, so the agent stopped. Nothing more was clicked.')
        await self.send({'type': 'status', 'text': 'Step approved by you'})

    async def ready(self, summary: str, booking: dict[str, Any] | None = None) -> dict[str, Any]:
        if self.site.kind == 'home' and self.lookup:
            return {'error': 'This is a service lookup. Show the visible options and prices with ask_user(kind=choice).'}
        self.booking = booking or {}
        await self.send({'type': 'ask', 'kind': 'confirm', 'summary': summary, 'booking': self.booking})
        if (await self.answer('confirm')).lower() not in ('yes', 'haan', 'approve'):
            raise Stopped('You declined, so nothing was booked.')
        self.approved = True
        await self.send({'type': 'status', 'text': 'Approved by you'})
        return {'result': 'The customer approved the review. For payment, hand control to them. Otherwise click the final confirm button once.'}


async def execute(agents: Agents, site: Site, device: str, task: str, emit: Emit, control: Control, area: str = '', bridge: Any = None) -> None:
    """Runs one task end to end; every outcome, including failures, is reported through emit.

    With a bridge, a real partner opens in the customer's own Chrome through the GharSaathi helper.
    """
    async def send(event: dict[str, Any]) -> None:
        with contextlib.suppress(*GONE):
            await emit(event)
    helper = bridge is not None and site.real
    try:
        if site.kind == 'home' and rules.EMERGENCY.search(task):
            raise Refused('For immediate danger, move to a safe place and contact local emergency services. A routine service visit cannot handle an emergency.')
        if site.real and not helper:
            raise Refused(f'{site.name} needs the GharSaathi helper in your Chrome. Install or update it, then refresh Studio.')
        with agents.lines.take():
            saved = not helper and agents.saved(device, site)
            await send({'type': 'opening', 'site': site.name, 'key': site.key, 'host': site.host, 'real': site.real, 'helper': helper, 'task': task})
            opening_area = home_start_area(task, area) if site.kind == 'home' else area
            if site.key == 'urbancompany':
                site = replace(site, start=home_catalogue_for(task, home_catalogues(site, opening_area), site.start_for(opening_area)))
            async with (bridge.page(site, opening_area) if helper else agents.page(site, device, opening_area)) as page:
                run = Run(agents, emit, site, task, page, control, area)
                await send({'type': 'started', 'site': site.name, 'key': site.key, 'host': site.host, 'real': site.real, 'helper': helper,
                            'split': getattr(page, 'split', False), 'saved_login': saved and not site.local, 'task': task})
                main, stopper, frames = asyncio.create_task(run.run()), asyncio.create_task(control.stop.wait()), asyncio.create_task(run.stream())
                try:
                    done, _ = await asyncio.wait({main, stopper}, timeout=RUN_SECONDS, return_when=asyncio.FIRST_COMPLETED)
                finally:
                    for task_to_stop in (main, stopper, frames):
                        if not task_to_stop.done():
                            task_to_stop.cancel()
                    await asyncio.gather(main, stopper, frames, return_exceptions=True)
                if main not in done:
                    if control.stop.is_set():
                        await send({'type': 'done', 'summary': 'Stopped. Nothing more was clicked.', 'stopped': True})
                    elif control.private:
                        await send({'type': 'done', 'stopped': True, 'summary': 'The session expired. The partner tab is still yours to finish privately.'})
                    else:
                        await send({'type': 'error', 'message': 'The agent took too long and stopped. Nothing more was clicked.'})
                elif isinstance(main.exception(), Stopped):
                    await send({'type': 'done', 'summary': str(main.exception()), 'stopped': True})
                elif main.exception():
                    raise main.exception()  # type: ignore[misc]
    except (Refused, NotFound) as error:
        await send({'type': 'error', 'message': str(error)})
    except Exception as error:
        from .helper import HelperGone
        if isinstance(error, HelperGone):
            await send({'type': 'done', 'summary': f'{error} Nothing more was clicked.', 'stopped': True})
            return
        log.exception('Browser agent failed')
        await send({'type': 'error', 'message': 'The browser agent is unavailable right now. Please try again.'})


def allowed_origin(ws: WebSocket, origins: list[str]) -> bool:
    origin = ws.headers.get('origin', '')
    same_site = urlsplit(origin).netloc == ws.headers.get('host') and urlsplit(origin).scheme in ('http', 'https')
    return origin in origins or same_site


async def serve_agent(ws: WebSocket, agents: Agents, origins: list[str]) -> None:
    if not allowed_origin(ws, origins):
        await ws.close(code=1008)
        return
    await ws.accept()
    try:
        start = await asyncio.wait_for(ws.receive_json(), 10)
        task, device = str(start.get('task', '')).strip()[:300], str(start.get('device', ''))
        key = str(start.get('site', ''))
        bridge = None
        if start.get('helper') == HANDOFF_PROTOCOL:
            from .helper import Bridge
            bridge = Bridge(ws.send_json)
        site = agents.sites.get(key) or REAL.get(key)
        area = str(start.get('area', ''))
        if not task or not site or not DEVICE.fullmatch(device):
            raise Refused('Say what to book, on a supported website.')
        if key == 'urbancompany' and bridge and not urban_helper_supported(start.get('helper_version')):
            raise Refused('Urban Company needs GharSaathi helper 1.4.0 or newer. Update the helper and refresh Studio.')
        control = Control()

        async def listen() -> None:
            try:
                while True:
                    message = await ws.receive_json()
                    if message.get('type') == 'stop':
                        control.stop.set()
                    elif message.get('type') == 'pause' and site.real and bridge:
                        control.request_pause()
                    elif message.get('type') == 'answer':
                        control.answer(message)
                    elif message.get('type') == 'browser_result' and bridge:
                        bridge.handle(message)
            finally:
                control.stop.set()
                if bridge:
                    bridge.close()

        listener = asyncio.create_task(listen())
        try:
            await execute(agents, site, device, task, ws.send_json, control, area, bridge)
        finally:
            listener.cancel()
            if bridge:
                bridge.close()
    except (Refused, NotFound) as error:
        await _fail(ws, str(error))
    except Exception:
        log.exception('Browser agent failed')
        await _fail(ws, 'The browser agent is unavailable right now. Please try again.')
    finally:
        with contextlib.suppress(*GONE):
            await ws.close()


async def _fail(ws: WebSocket, message: str) -> None:
    with contextlib.suppress(*GONE):
        await ws.send_json({'type': 'error', 'message': message})
