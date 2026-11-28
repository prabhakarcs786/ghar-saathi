"""Saathi Dineout (demo): a stand-in restaurant booking website with its own phone + OTP login.

The browser agent operates this site through a real browser, exactly as it would a real partner
website, so the demo shows agentic web booking without touching anyone's real account.
"""
import html
import itertools
import re
import secrets
import time
from dataclasses import dataclass, field

from fastapi import APIRouter, Cookie, Form, Request
from fastapi.responses import HTMLResponse, RedirectResponse, Response

PREFIX = '/partner/dineout'
COOKIE = 'sdo_session'
OTP_TTL_S, OTP_TRIES, SESSION_TTL_S = 300, 5, 30 * 24 * 3600
PHONE = re.compile(r'[6-9]\d{9}')


@dataclass(frozen=True)
class Venue:
    slug: str
    name: str
    city: str
    area: str
    cuisine: str
    rating: float
    for_two: int


VENUES = (
    Venue('malgudi-mess', 'Malgudi Mess', 'Bengaluru', 'Indiranagar', 'South Indian', 4.5, 700),
    Venue('byte-and-brew', 'Byte & Brew Café', 'Bengaluru', 'Indiranagar', 'Café', 4.2, 900),
    Venue('coastal-tiffin-house', 'Coastal Tiffin House', 'Bengaluru', 'Koramangala', 'Coastal', 4.4, 1000),
    Venue('nandini-kitchen', 'Nandini Kitchen', 'Bengaluru', 'HSR Layout', 'Andhra', 4.3, 800),
    Venue('chandni-dhaba', 'Chandni Dhaba', 'Delhi NCR', 'Connaught Place', 'North Indian', 4.4, 900),
    Venue('purani-haveli-grill', 'Purani Haveli Grill', 'Delhi NCR', 'Connaught Place', 'Mughlai', 4.6, 1400),
    Venue('aravalli-kitchen', 'Aravalli Kitchen', 'Delhi NCR', 'Gurugram', 'Rajasthani', 4.3, 1100),
    Venue('yamuna-tiffin-co', 'Yamuna Tiffin Co.', 'Delhi NCR', 'Noida', 'North Indian', 4.1, 700),
)
DAYS = ('Today', 'Tomorrow')
TIMES = ('1:00 PM', '7:30 PM', '8:00 PM', '8:30 PM', '9:00 PM', '9:30 PM')
GUESTS = tuple(range(1, 11))


@dataclass
class Store:
    otps: dict[str, tuple[str, float, int]] = field(default_factory=dict)
    sessions: dict[str, tuple[str, float]] = field(default_factory=dict)
    bookings: dict[str, list[dict[str, str]]] = field(default_factory=dict)
    sms: dict[str, str] = field(default_factory=dict)
    numbers: itertools.count = field(default_factory=lambda: itertools.count(1001))

    def send_otp(self, phone: str) -> None:
        code = f'{secrets.randbelow(10**6):06d}'
        self.otps[phone] = (code, time.time() + OTP_TTL_S, 0)
        self.sms[phone] = f'Saathi Dineout: {code} is your OTP to sign in. Do not share it.'

    def verify(self, phone: str, code: str) -> str | None:
        expected, until, tries = self.otps.get(phone, ('', 0.0, OTP_TRIES))
        if tries >= OTP_TRIES or time.time() > until:
            self.otps.pop(phone, None)
            return None
        if not secrets.compare_digest(code.strip(), expected):
            self.otps[phone] = (expected, until, tries + 1)
            return None
        del self.otps[phone]
        token = secrets.token_urlsafe(32)
        self.sessions[token] = (phone, time.time() + SESSION_TTL_S)
        return token

    def phone(self, token: str | None) -> str | None:
        phone, until = self.sessions.get(token or '', ('', 0.0))
        return phone if time.time() < until else None


STORE = Store()


def latest_sms(phone: str) -> str | None:
    """The demo stands in for an SMS gateway; the customer reads this, never the model."""
    return STORE.sms.get(phone)


def masked(phone: str) -> str:
    return f'+91 {phone[:2]}••••••{phone[-2:]}'


STYLE = """
*{box-sizing:border-box}body{margin:0;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#fff7f2;color:#2b1d16}
header{display:flex;align-items:center;gap:14px;padding:14px 28px;background:#e8572a;color:#fff}header b{font-size:20px}
header .who{margin-left:auto;font-size:14px}header a{color:#fff}
.demo{background:#ffe0d2;color:#7a2e12;text-align:center;font-size:13px;padding:6px}
main{max-width:900px;margin:0 auto;padding:24px}h1{font-size:26px;margin:4px 0 16px}
.card{background:#fff;border:1px solid #f0d8cc;border-radius:14px;padding:18px;margin-bottom:14px}
.grid{display:grid;grid-template-columns:repeat(2,1fr);gap:14px}.venue h2{margin:0 0 4px;font-size:19px}
.meta{color:#7c5a4b;font-size:14px}.btn,button{display:inline-block;background:#e8572a;color:#fff;border:0;border-radius:10px;padding:11px 18px;font-size:15px;font-weight:600;text-decoration:none;cursor:pointer;margin-top:10px}
.ghost{background:#fff;color:#e8572a;border:1px solid #e8572a}input[type=text],input[type=tel],input[type=password],input[type=search]{font-size:17px;padding:11px;border:1px solid #d9b8a8;border-radius:10px;width:280px}
label.field{display:block;margin:12px 0 6px;font-weight:600}.chips{display:flex;flex-wrap:wrap;gap:8px}
.chips input{position:absolute;opacity:0}.chips label{border:1px solid #d9b8a8;border-radius:999px;padding:8px 14px;cursor:pointer;background:#fff}
.chips input:checked+span{color:#fff}.chips label:has(input:checked){background:#e8572a;color:#fff;border-color:#e8572a}
.tabs{display:flex;gap:8px;margin-bottom:14px}.tabs a{padding:8px 14px;border-radius:999px;border:1px solid #d9b8a8;color:#2b1d16;text-decoration:none;background:#fff}.tabs a.on{background:#2b1d16;color:#fff}
.err{color:#b42318;font-weight:600}.ok{color:#127a3a;font-weight:700;font-size:20px}dl{display:grid;grid-template-columns:140px 1fr;gap:8px 12px}dt{color:#7c5a4b}dd{margin:0;font-weight:600}
"""


def page(title: str, body: str, phone: str | None = None) -> HTMLResponse:
    who = f'<span class="who">Signed in as {masked(phone)} · <a href="{PREFIX}/bookings">My bookings</a> · <a href="{PREFIX}/logout">Sign out</a></span>' if phone else ''
    return HTMLResponse(f'<!doctype html><html lang="en"><head><meta charset="utf-8"><title>{html.escape(title)} · Saathi Dineout</title><style>{STYLE}</style></head>'
                        f'<body><header><b>Saathi Dineout</b><span>Table bookings</span>{who}</header>'
                        f'<div class="demo">Demo partner website for GharSaathi. No real restaurant is booked.</div><main>{body}</main></body></html>',
                        headers={'Cache-Control': 'no-store'})


def chips(name: str, values: tuple, checked: str) -> str:
    return '<div class="chips">' + ''.join(
        f'<label><input type="radio" name="{name}" value="{html.escape(str(value))}"{" checked" if str(value) == checked else ""}><span>{html.escape(str(value))}</span></label>'
        for value in values) + '</div>'


def router() -> APIRouter:
    r = APIRouter(prefix=PREFIX)

    def to_login() -> RedirectResponse:
        return RedirectResponse(f'{PREFIX}/login', status_code=303)

    @r.get('/login')
    def login_form(error: str = '') -> HTMLResponse:
        note = f'<p class="err">{html.escape(error)}</p>' if error else ''
        return page('Sign in', f'<h1>Sign in to book a table</h1><div class="card">{note}<form method="post" action="{PREFIX}/login">'
                    '<label class="field" for="phone">Mobile number</label><input id="phone" name="phone" type="tel" autocomplete="tel" inputmode="numeric" placeholder="10-digit mobile number" required> '
                    '<button>Send OTP</button></form></div>')

    @r.post('/login')
    def send_otp(phone: str = Form('')) -> Response:
        phone = re.sub(r'\D', '', phone)[-10:]
        if not PHONE.fullmatch(phone):
            return RedirectResponse(f'{PREFIX}/login?error=Enter+a+valid+10-digit+mobile+number', status_code=303)
        STORE.send_otp(phone)
        return page('Enter OTP', f'<h1>Enter the OTP</h1><div class="card"><p>We sent a 6-digit OTP to {masked(phone)}.</p><form method="post" action="{PREFIX}/verify">'
                    f'<input type="hidden" name="phone" value="{phone}"><label class="field" for="otp">OTP</label>'
                    '<input id="otp" name="otp" type="password" autocomplete="one-time-code" inputmode="numeric" maxlength="6" required> <button>Verify and sign in</button></form></div>')

    @r.post('/verify')
    def verify(phone: str = Form(''), otp: str = Form('')) -> Response:
        token = STORE.verify(phone, otp)
        if not token:
            return RedirectResponse(f'{PREFIX}/login?error=That+OTP+was+wrong+or+expired.+Request+a+new+one.', status_code=303)
        response = RedirectResponse(f'{PREFIX}/', status_code=303)
        response.set_cookie(COOKIE, token, max_age=SESSION_TTL_S, httponly=True, samesite='lax', path=PREFIX)
        return response

    @r.get('/logout')
    def logout(sdo_session: str | None = Cookie(None)) -> Response:
        STORE.sessions.pop(sdo_session or '', None)
        response = RedirectResponse(f'{PREFIX}/login', status_code=303)
        response.delete_cookie(COOKIE, path=PREFIX)
        return response

    @r.get('/')
    def home(city: str = 'Bengaluru', q: str = '', sdo_session: str | None = Cookie(None)) -> Response:
        phone = STORE.phone(sdo_session)
        if not phone:
            return to_login()
        city = city if city in ('Bengaluru', 'Delhi NCR') else 'Bengaluru'
        words = q.lower().split()
        found = [v for v in VENUES if v.city == city and all(w in f'{v.name} {v.area} {v.cuisine}'.lower() for w in words)]
        tabs = ''.join(f'<a class="{"on" if c == city else ""}" href="{PREFIX}/?city={c.replace(" ", "+")}">{c}</a>' for c in ('Bengaluru', 'Delhi NCR'))
        cards = ''.join(f'<div class="card venue"><h2>{html.escape(v.name)}</h2><div class="meta">{v.area} · {v.cuisine} · ★ {v.rating} · ₹{v.for_two} for two</div>'
                        f'<a class="btn" href="{PREFIX}/r/{v.slug}">Book a table</a></div>' for v in found) or '<p>No restaurants match. Try another area or cuisine.</p>'
        search = (f'<form method="get" action="{PREFIX}/"><input type="hidden" name="city" value="{city}"><input type="search" name="q" value="{html.escape(q)}" '
                  'placeholder="Search area, cuisine or restaurant" aria-label="Search restaurants"> <button>Search</button></form>')
        return page('Restaurants', f'<h1>Book a table</h1><div class="tabs">{tabs}</div>{search}<div class="grid" style="margin-top:16px">{cards}</div>', phone)

    def venue_or_none(slug: str) -> Venue | None:
        return next((v for v in VENUES if v.slug == slug), None)

    @r.get('/r/{slug}')
    def venue(slug: str, sdo_session: str | None = Cookie(None)) -> Response:
        phone, v = STORE.phone(sdo_session), venue_or_none(slug)
        if not phone:
            return to_login()
        if not v:
            return RedirectResponse(f'{PREFIX}/', status_code=303)
        return page(v.name, f'<h1>{html.escape(v.name)}</h1><div class="meta">{v.area}, {v.city} · {v.cuisine} · ₹{v.for_two} for two</div>'
                    f'<form class="card" method="post" action="{PREFIX}/r/{v.slug}/review" style="margin-top:14px">'
                    f'<label class="field">Day</label>{chips("day", DAYS, "Today")}<label class="field">Time</label>{chips("time", TIMES, "")}'
                    f'<label class="field">Guests</label>{chips("guests", GUESTS, "2")}<button>Continue</button></form>', phone)

    def read(form: dict) -> tuple[str, str, str] | None:
        day, slot, guests = str(form.get('day', '')), str(form.get('time', '')), str(form.get('guests', ''))
        return (day, slot, guests) if day in DAYS and slot in TIMES and guests in {str(g) for g in GUESTS} else None

    @r.post('/r/{slug}/review')
    async def review(slug: str, request: Request, sdo_session: str | None = Cookie(None)) -> Response:
        phone, v = STORE.phone(sdo_session), venue_or_none(slug)
        if not phone or not v:
            return to_login()
        choice = read(dict(await request.form()))
        if not choice:
            return page(v.name, f'<p class="err">Choose a day, a time and the number of guests.</p><a class="btn ghost" href="{PREFIX}/r/{v.slug}">Back</a>', phone)
        day, slot, guests = choice
        hidden = ''.join(f'<input type="hidden" name="{k}" value="{html.escape(val)}">' for k, val in (('day', day), ('time', slot), ('guests', guests)))
        return page('Review booking', f'<h1>Review your booking</h1><div class="card"><dl><dt>Restaurant</dt><dd>{html.escape(v.name)}, {v.area}</dd>'
                    f'<dt>When</dt><dd>{day}, {slot}</dd><dt>Guests</dt><dd>{guests}</dd><dt>Payment</dt><dd>Free table booking · pay at the restaurant</dd></dl>'
                    f'<form method="post" action="{PREFIX}/r/{v.slug}/confirm">{hidden}<button>Confirm booking</button> <a class="btn ghost" href="{PREFIX}/r/{v.slug}">Change</a></form></div>', phone)

    @r.post('/r/{slug}/confirm')
    async def confirm(slug: str, request: Request, sdo_session: str | None = Cookie(None)) -> Response:
        phone, v = STORE.phone(sdo_session), venue_or_none(slug)
        if not phone or not v:
            return to_login()
        choice = read(dict(await request.form()))
        if not choice:
            return RedirectResponse(f'{PREFIX}/r/{slug}', status_code=303)
        day, slot, guests = choice
        code = f'SDO-{next(STORE.numbers)}'
        STORE.bookings.setdefault(phone, []).append({'id': code, 'venue': v.name, 'area': v.area, 'when': f'{day}, {slot}', 'guests': guests})
        return page('Booked', f'<h1 class="ok">Table booked</h1><div class="card"><dl><dt>Booking ID</dt><dd>{code}</dd><dt>Restaurant</dt><dd>{html.escape(v.name)}, {v.area}</dd>'
                    f'<dt>When</dt><dd>{day}, {slot}</dd><dt>Guests</dt><dd>{guests}</dd></dl></div><a class="btn ghost" href="{PREFIX}/">Book another table</a>', phone)

    @r.get('/bookings')
    def bookings(sdo_session: str | None = Cookie(None)) -> Response:
        phone = STORE.phone(sdo_session)
        if not phone:
            return to_login()
        rows = ''.join(f'<div class="card"><b>{b["id"]}</b> · {html.escape(b["venue"])}, {b["area"]} · {b["when"]} · {b["guests"]} guests</div>' for b in reversed(STORE.bookings.get(phone, [])))
        return page('My bookings', f'<h1>My bookings</h1>{rows or "<p>No bookings yet.</p>"}<a class="btn ghost" href="{PREFIX}/">Back</a>', phone)

    return r
