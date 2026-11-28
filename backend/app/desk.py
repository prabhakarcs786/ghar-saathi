"""The booking desk: every agent tool runs here, against SQLite, with the business rules enforced server-side."""
import hashlib
import hmac
import json
import secrets
import sqlite3
import threading
import time
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from typing import Any

from . import partners, rules

SCHEMA = """
create table if not exists sessions (
  id text primary key, language text not null, area text not null, phase text not null, issue text,
  category text, provider text, price_low integer, price_high integer, slot text,
  emergency integer not null default 0, assisted integer not null default 0, reason text, duplicate_of text,
  draft_version integer not null default 0, proposed_at integer, created integer not null, updated integer not null);
create table if not exists turns (
  id integer primary key, session_id text not null references sessions(id), who text not null, text text not null,
  clarity real not null, at integer not null, latency_ms integer);
create table if not exists tokens (
  hash text primary key, session_id text not null references sessions(id), draft_version integer not null,
  expires integer not null, used_at integer);
create table if not exists bookings (
  id text primary key references sessions(id), service text not null, provider text not null, area text not null,
  slot text not null, price_low integer not null, price_high integer not null, language text not null,
  status text not null, version integer not null, created integer not null, updated integer not null);
create table if not exists notices (
  id integer primary key, booking_id text not null references bookings(id), channel text not null,
  to_phone text not null, text text not null, at integer not null);
create table if not exists approvals (
  id integer primary key, session_id text not null references sessions(id), reason text not null,
  price_low integer not null, price_high integer not null, status text not null, decided_at integer);
create table if not exists events (
  id integer primary key, session_id text, tool text not null, detail text not null, ms integer not null,
  status text not null, at integer not null);
"""


class Refused(Exception):
    """A request the business rules do not allow. The message is safe to show and to speak."""


class NotFound(Exception):
    pass


def _hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


class Desk:
    def __init__(self, path: str = ':memory:', clock: Callable[[], int] = lambda: int(time.time() * 1000)):
        self.db = sqlite3.connect(path, check_same_thread=False, isolation_level=None)
        self.db.row_factory = sqlite3.Row
        self.db.execute('pragma foreign_keys = on')
        self.db.executescript(SCHEMA)
        # Columns added after the first release; older databases gain them on start.
        for table, column in (('turns', 'latency_ms integer'), ('sessions', "details text not null default '{}'"), ('bookings', "details text not null default ''")):
            if column.split()[0] not in {row['name'] for row in self.db.execute(f'pragma table_info({table})')}:
                self.db.execute(f'alter table {table} add column {column}')
        self.lock = threading.RLock()
        self.clock = clock

    @contextmanager
    def _tx(self) -> Iterator[sqlite3.Connection]:
        with self.lock:
            self.db.execute('begin immediate')
            try:
                yield self.db
                self.db.execute('commit')
            except BaseException:
                self.db.execute('rollback')
                raise

    def _log(self, db: sqlite3.Connection, session_id: str | None, tool: str, detail: str, started: float, status: str = 'done') -> None:
        ms = round((time.perf_counter() - started) * 1000)
        db.execute('insert into events (session_id, tool, detail, ms, status, at) values (?, ?, ?, ?, ?, ?)', (session_id, tool, detail, ms, status, self.clock()))

    def _run(self, tool: str, session_id: str, action: Callable[[sqlite3.Connection, sqlite3.Row], tuple[dict[str, Any], str, str]]) -> dict[str, Any]:
        """Runs one tool in a transaction and records it in the audit log, including refusals."""
        started = time.perf_counter()
        try:
            with self._tx() as db:
                session = self._session(db, session_id)
                if tool in ('propose_booking', 'confirm_booking', 'cancel_booking') and db.execute(
                    "select 1 from events where session_id = ? and tool in ('book_on_website', 'web_booking') and status = 'done' limit 1",
                    (session_id,),
                ).fetchone():
                    if session['phase'] == 'confirmed':
                        raise Refused('Manage this booking on the partner website.')
                    raise Refused('Use Saathi’s browser to review, approve or stop this partner request.')
                result, detail, status = action(db, session)
                self._log(db, session_id, tool, detail, started, status)
                return result
        except Refused as error:
            with self._tx() as db:
                self._log(db, session_id, tool, f'Refused: {error}', started, 'refused')
            raise

    def _session(self, db: sqlite3.Connection, session_id: str) -> sqlite3.Row:
        row = db.execute('select * from sessions where id = ?', (session_id,)).fetchone()
        if not row:
            raise NotFound(f'No session {session_id}')
        return row

    def _update(self, db: sqlite3.Connection, session_id: str, **fields: Any) -> None:
        fields['updated'] = self.clock()
        names = ', '.join(f'{name} = ?' for name in fields)
        db.execute(f'update sessions set {names} where id = ?', (*fields.values(), session_id))

    @staticmethod
    def _expect(session: sqlite3.Row, *phases: str) -> None:
        if session['phase'] not in phases:
            raise Refused(f'This step is not available while the session is {session["phase"]}.')

    @staticmethod
    def _details(session: sqlite3.Row) -> dict[str, Any]:
        return json.loads(session['details'] or '{}')

    def _readback(self, session: sqlite3.Row, slot: str) -> str:
        partner = partners.for_category(session['category'])
        details = self._details(session)
        parts = [session['provider'], partner.describe(session['category'], details), slot, session['area'] if partner.show_area else '', f'{partner.label} {rules.estimate(session["price_low"], session["price_high"])}']
        return ', '.join(part for part in parts if part) + '.'

    # Sessions and transcript

    def start_session(self, language: str, area: str) -> dict[str, Any]:
        if language not in rules.LANGUAGES or area not in rules.AREAS:
            raise Refused('Unsupported language or service area.')
        with self._tx() as db:
            # Starts above the browser demo's own numbering so both can share one dashboard.
            number = db.execute('select count(*) from sessions').fetchone()[0] + 2001
            now = self.clock()
            db.execute('insert into sessions (id, language, area, phase, created, updated) values (?, ?, ?, ?, ?, ?)', (f'GS-{number}', language, area, 'listening', now, now))
        return self.session(f'GS-{number}')

    def add_turn(self, session_id: str, who: str, text: str, clarity: float = 1.0, latency_ms: int | None = None) -> None:
        if who not in ('customer', 'agent') or not text.strip() or len(text) > 2000 or not 0 <= clarity <= 1:
            raise Refused('Invalid transcript turn.')
        with self._tx() as db:
            self._session(db, session_id)
            db.execute('insert into turns (session_id, who, text, clarity, at, latency_ms) values (?, ?, ?, ?, ?, ?)', (session_id, who, text.strip(), clarity, self.clock(), latency_ms))

    def _last_customer_turn(self, db: sqlite3.Connection, session_id: str, since: int = 0) -> sqlite3.Row | None:
        return db.execute("select * from turns where session_id = ? and who = 'customer' and at >= ? order by id desc limit 1", (session_id, since)).fetchone()

    # Agent tools

    def classify_issue(self, session_id: str, description: str, category: str | None = None, emergency: bool = False, **given: Any) -> dict[str, Any]:
        def action(db: sqlite3.Connection, session: sqlite3.Row):
            self._expect(session, 'listening', 'clarify')
            if emergency or rules.EMERGENCY.search(description):
                reason = 'Emergency request routed to a coordinator.'
                self._update(db, session_id, phase='escalated', issue=description, emergency=1, assisted=1, reason=reason)
                return {'emergency': True, 'next': 'Give safety advice: move to a safe place and call local emergency services for immediate danger. A coordinator will follow up. Do not book a visit.'}, reason, 'hold'
            found = category if category in rules.CATEGORIES else rules.guess_category(description)
            if not found:
                self._update(db, session_id, phase='clarify', issue=description)
                return {'category': None, 'next': 'Ask what the customer needs: a home service (plumbing, electrical, AC service, cleaning), a restaurant table, or travel (cab, train, bus, flight).'}, 'One more detail needed', 'hold'
            partner = partners.for_category(found)
            details = {**self._details(session), **{key: value for key, value in given.items() if value is not None and key in partner.required(found)}}
            try:
                partner.validate(found, session['area'], details)
            except partners.InvalidDetails as error:
                raise Refused(str(error)) from error
            missing = [label for key, label in partner.required(found).items() if key not in details]
            if missing:
                self._update(db, session_id, phase='clarify', issue=description, category=found, details=json.dumps(details))
                return {'category': None, 'next': f'Ask for the {" and ".join(missing)}, then call classify_issue again with the category and all details.'}, f'{found} · needs {", ".join(missing)}', 'hold'
            self._update(db, session_id, phase='classified', issue=description, category=found, details=json.dumps(details))
            summary = partner.describe(found, details)
            return {'category': found, 'next': 'Call check_duplicate.'}, f'{found} · {summary or "routine request"}', 'done'
        return self._run('classify_issue', session_id, action)

    def check_duplicate(self, session_id: str) -> dict[str, Any]:
        def action(db: sqlite3.Connection, session: sqlite3.Row):
            self._expect(session, 'classified')
            prior = db.execute("select * from bookings where service = ? and status != 'Cancelled' and id != ? and created >= ? order by created desc limit 1", (session['category'], session_id, self.clock() - rules.DUPLICATE_WINDOW_MS)).fetchone()
            if prior:
                self._update(db, session_id, phase='duplicate', duplicate_of=prior['id'])
                return {'duplicate_of': prior['id'], 'slot': prior['slot'], 'next': 'Ask whether this is the same issue, then call resolve_duplicate.'}, f'Matches {prior["id"]} · {prior["slot"]}', 'hold'
            self._update(db, session_id, phase='matching')
            return {'duplicate_of': None, 'next': 'Call find_providers.'}, 'No recent booking for this service', 'done'
        return self._run('check_duplicate', session_id, action)

    def resolve_duplicate(self, session_id: str, same_issue: bool) -> dict[str, Any]:
        def action(db: sqlite3.Connection, session: sqlite3.Row):
            self._expect(session, 'duplicate')
            if same_issue:
                self._update(db, session_id, phase='merged')
                return {'kept': session['duplicate_of'], 'next': 'Tell the customer the existing booking is kept and nothing new was booked.'}, f'Kept existing booking {session["duplicate_of"]}', 'done'
            self._update(db, session_id, phase='matching')
            return {'kept': None, 'next': 'Call find_providers.'}, 'Customer reports a separate issue', 'done'
        return self._run('check_duplicate', session_id, action)

    def find_providers(self, session_id: str) -> dict[str, Any]:
        def action(db: sqlite3.Connection, session: sqlite3.Row):
            self._expect(session, 'matching')
            provider = partners.for_category(session['category']).match(session['category'], session['area'], self._details(session))
            if not provider:
                reason = f'No demo {session["category"].lower()} partner for this request'
                self._update(db, session_id, phase='unavailable', reason=reason)
                return {'provider': None, 'next': 'Tell the customer this is not available in the demo and nothing was booked. Offer to help with something else.'}, reason, 'hold'
            self._update(db, session_id, phase='pricing', provider=provider)
            return {'provider': provider, 'area': session['area'], 'next': 'Call get_quote.'}, f'{provider} · {session["area"]}', 'done'
        return self._run('find_providers', session_id, action)

    def get_quote(self, session_id: str) -> dict[str, Any]:
        def action(db: sqlite3.Connection, session: sqlite3.Row):
            self._expect(session, 'pricing')
            partner = partners.for_category(session['category'])
            quote = partner.quote(session['category'], session['area'], self._details(session), session['issue'] or '')
            low, high, slots = quote.low, quote.high, partner.slots(session['category'])
            if quote.approval:
                self._update(db, session_id, phase='approval', price_low=low, price_high=high, assisted=1, reason=quote.approval)
                db.execute("insert into approvals (session_id, reason, price_low, price_high, status) values (?, ?, ?, ?, 'pending')", (session_id, quote.approval, low, high))
                return {'estimate': rules.estimate(low, high), 'needs_approval': True, 'reason': quote.approval, 'slots': slots, 'next': 'Tell the customer a coordinator is checking this. Wait for the decision.'}, f'{rules.estimate(low, high)} · approval required', 'hold'
            self._update(db, session_id, phase='drafting', price_low=low, price_high=high)
            return {'estimate': rules.estimate(low, high), 'price_kind': partner.label, 'needs_approval': False, 'slots': slots, 'next': 'Agree one of these slots, then call propose_booking.'}, rules.estimate(low, high), 'done'
        return self._run('get_quote', session_id, action)

    def propose_booking(self, session_id: str, slot: str) -> dict[str, Any]:
        def action(db: sqlite3.Connection, session: sqlite3.Row):
            self._expect(session, 'drafting', 'review', 'confirmed')
            options = partners.for_category(session['category']).slots(session['category'])
            if slot not in options:
                raise Refused(f'Unavailable slot. Offer one of: {", ".join(options)}.')
            version = session['draft_version'] + 1
            now = self.clock()
            token = secrets.token_urlsafe(24)
            self._update(db, session_id, phase='review', slot=slot, draft_version=version, proposed_at=now)
            db.execute('insert into tokens (hash, session_id, draft_version, expires) values (?, ?, ?, ?)', (_hash(token), session_id, version, now + rules.TOKEN_TTL_MS))
            result = {'readback': self._readback(session, slot), 'confirmation_token': token, 'next': 'Read this back in the customer’s language and ask for a clear yes. Only then call confirm_booking with the token.'}
            return result, f'Draft v{version} ready for read-back · {slot}', 'done'
        return self._run('propose_booking', session_id, action)

    def confirm_booking(self, session_id: str, token: str) -> dict[str, Any]:
        def action(db: sqlite3.Connection, session: sqlite3.Row):
            self._expect(session, 'review')
            stored = db.execute('select * from tokens where hash = ?', (_hash(token),)).fetchone()
            if not stored or not hmac.compare_digest(stored['session_id'], session_id):
                raise Refused('That confirmation token is not valid for this booking.')
            if stored['used_at']:
                raise Refused('That confirmation token has already been used.')
            if stored['draft_version'] != session['draft_version']:
                raise Refused('The booking details changed after this token was issued. Read back the new details first.')
            if stored['expires'] < self.clock():
                raise Refused('The confirmation expired. Read the details back again.')
            answer = self._last_customer_turn(db, session_id, session['proposed_at'])
            if not answer or not rules.is_yes(answer['text']) or answer['clarity'] < rules.MIN_CLARITY:
                raise Refused('The customer has not clearly said yes to these details yet.')
            now = self.clock()
            db.execute('update tokens set used_at = ? where hash = ?', (now, stored['hash']))
            self._update(db, session_id, phase='confirmed')
            existing = db.execute('select * from bookings where id = ?', (session_id,)).fetchone()
            partner = partners.for_category(session['category'])
            price = f'{partner.label.capitalize()} {rules.estimate(session["price_low"], session["price_high"])}'
            summary = partner.describe(session['category'], self._details(session))
            if existing:
                db.execute("update bookings set slot = ?, provider = ?, price_low = ?, price_high = ?, status = 'Rescheduled', version = version + 1, updated = ? where id = ?", (session['slot'], session['provider'], session['price_low'], session['price_high'], now, session_id))
                text = f'GharSaathi: Booking {session_id} rescheduled to {session["slot"]} with {session["provider"]}. {price}.'
            else:
                db.execute("insert into bookings (id, service, provider, area, slot, price_low, price_high, language, status, version, created, updated, details) values (?, ?, ?, ?, ?, ?, ?, ?, 'Booked', 1, ?, ?, ?)", (session_id, session['category'], session['provider'], session['area'], session['slot'], session['price_low'], session['price_high'], session['language'], now, now, summary[:1].upper() + summary[1:]))
                what = ', '.join(part for part in (session['provider'], summary, session['slot'], session['area'] if partner.show_area else '') if part)
                text = f'GharSaathi: Booking {session_id} confirmed. {what}. {price}. Reply CANCEL to cancel.'
            self._notify(db, session_id, text)
            return {'booking_id': session_id, 'status': 'Rescheduled' if existing else 'Booked', 'next': 'Confirm the booking back to the customer and mention the WhatsApp message.'}, f'Booking {session_id} {"rescheduled" if existing else "confirmed"}', 'done'
        return self._run('confirm_booking', session_id, action)

    def cancel_booking(self, session_id: str) -> dict[str, Any]:
        def action(db: sqlite3.Connection, session: sqlite3.Row):
            if session['phase'] in ('cancelled', 'rejected', 'merged'):
                raise Refused('There is nothing to cancel.')
            said = self._last_customer_turn(db, session_id)
            words = said['text'] if said else ''
            if not rules.CANCEL.search(words) and not (session['phase'] != 'confirmed' and rules.DECLINE.search(words)):
                raise Refused('The customer has not asked to cancel.')
            self._update(db, session_id, phase='cancelled')
            booking = db.execute("select * from bookings where id = ? and status != 'Cancelled'", (session_id,)).fetchone()
            if booking:
                db.execute("update bookings set status = 'Cancelled', version = version + 1, updated = ? where id = ?", (self.clock(), session_id))
                self._notify(db, session_id, f'GharSaathi: Booking {session_id} has been cancelled. Nothing is booked now.')
            return {'cancelled': True, 'had_booking': bool(booking), 'next': 'Tell the customer nothing is scheduled.'}, 'Cancelled by customer', 'done'
        return self._run('cancel_booking', session_id, action)

    def escalate_to_human(self, session_id: str, reason: str) -> dict[str, Any]:
        def action(db: sqlite3.Connection, session: sqlite3.Row):
            if session['phase'] in rules.TERMINAL or session['phase'] == 'confirmed':
                raise Refused('This session is already closed.')
            self._update(db, session_id, phase='escalated', assisted=1, reason=reason[:300])
            return {'escalated': True, 'next': 'Tell the customer a coordinator will call back.'}, reason[:300], 'hold'
        return self._run('escalate_to_human', session_id, action)

    # Bookings made on a partner website by the browser agent

    def web_started(self, session_id: str, site: str, task: str, category: str = 'Restaurant table', area: str | None = None) -> None:
        def action(db: sqlite3.Connection, session: sqlite3.Row):
            self._update(db, session_id, phase='matching', category=category, issue=task[:500], provider=None, slot=None, details='{}', reason=None,
                         area=area if area in rules.AREAS else session['area'])
            return {}, f'{site} · {task[:160]}', 'done'
        self._run('book_on_website', session_id, action)

    def web_review(self, session_id: str, venue: str, when: str, guests: int | None, price: int | None = None, from_place: str = '', to_place: str = '') -> None:
        def action(db: sqlite3.Connection, session: sqlite3.Row):
            if price:
                low = high = int(price)
            elif guests and session['category'] == 'Restaurant table':
                low, high = partners.Restaurants.per_person[0] * guests, partners.Restaurants.per_person[1] * guests
            else:
                low = high = 0
            details = {key: value for key, value in (('party_size' if session['category'] == 'Restaurant table' else 'passengers', guests),
                                                     ('from_place', from_place[:80]), ('to_place', to_place[:80])) if value}
            self._update(db, session_id, phase='review', provider=venue[:120], slot=when[:80], details=json.dumps(details),
                         price_low=low, price_high=high, proposed_at=self.clock())
            return {}, f'Waiting for the customer\u2019s yes · {venue}, {when}', 'hold'
        self._run('ready_to_confirm', session_id, action)

    def customer_said_yes(self, session_id: str, since: int) -> bool:
        with self._tx() as db:
            answer = self._last_customer_turn(db, session_id, since)
        return bool(answer) and rules.is_yes(answer['text']) and answer['clarity'] >= rules.MIN_CLARITY

    def web_booked(self, session_id: str, site: str, reference: str) -> dict[str, Any]:
        def action(db: sqlite3.Connection, session: sqlite3.Row):
            self._expect(session, 'review')
            if db.execute('select 1 from bookings where id = ?', (session_id,)).fetchone():
                raise Refused('This session already has a booking.')
            now = self.clock()
            details = self._details(session)
            if session['category'] == 'Restaurant table':
                summary = f'Table for {details["party_size"]}' if details.get('party_size') else 'Table'
            else:
                route = ' to '.join(part for part in (details.get('from_place'), details.get('to_place')) if part)
                summary = f'{session["category"]} {route}'.strip()
            self._update(db, session_id, phase='confirmed')
            db.execute("insert into bookings (id, service, provider, area, slot, price_low, price_high, language, status, version, created, updated, details) values (?, ?, ?, ?, ?, ?, ?, ?, 'Booked', 1, ?, ?, ?)",
                       (session_id, session['category'], session['provider'], session['area'], session['slot'], session['price_low'], session['price_high'], session['language'], now, now, f'{summary} · {site} ref {reference}'))
            description = ', '.join(filter(None, (session['provider'], summary[0].lower() + summary[1:], session['slot'])))
            self._notify(db, session_id, f'GharSaathi: Booking {session_id} confirmed on {site} (ref {reference}). {description}. Manage this booking on the partner website.')
            return {'booking_id': session_id, 'reference': reference}, f'Booked on {site} · ref {reference}', 'done'
        return self._run('web_booking', session_id, action)

    def web_stopped(self, session_id: str, reason: str) -> None:
        def action(db: sqlite3.Connection, session: sqlite3.Row):
            if session['phase'] != 'confirmed':
                self._update(db, session_id, phase='cancelled', reason=reason[:300])
            return {}, reason[:300], 'hold'
        self._run('book_on_website', session_id, action)

    def web_search_finished(self, session_id: str, summary: str) -> None:
        def action(db: sqlite3.Connection, session: sqlite3.Row):
            if session['phase'] == 'matching':
                self._update(db, session_id, phase='listening')
            return {}, summary[:300], 'done'
        self._run('website_search', session_id, action)

    def _notify(self, db: sqlite3.Connection, booking_id: str, text: str) -> None:
        started = time.perf_counter()
        db.execute("insert into notices (booking_id, channel, to_phone, text, at) values (?, 'WhatsApp', ?, ?, ?)", (booking_id, rules.CUSTOMER_PHONE, text, self.clock()))
        self._log(db, booking_id, 'notify_customer', f'WhatsApp to {rules.CUSTOMER_PHONE}', started)

    # Coordinator

    def decide_approval(self, approval_id: int, approved: bool, price_low: int | None = None, price_high: int | None = None) -> dict[str, Any]:
        started = time.perf_counter()
        with self._tx() as db:
            approval = db.execute("select * from approvals where id = ? and status = 'pending'", (approval_id,)).fetchone()
            if not approval:
                raise NotFound(f'No pending approval {approval_id}')
            low = approval['price_low'] if price_low is None else price_low
            high = approval['price_high'] if price_high is None else price_high
            if not 0 < low <= high <= rules.MAX_ESTIMATE:
                raise Refused('Enter a valid estimate range.')
            db.execute('update approvals set status = ?, price_low = ?, price_high = ?, decided_at = ? where id = ?', ('approved' if approved else 'rejected', low, high, self.clock(), approval_id))
            self._update(db, approval['session_id'], phase='drafting' if approved else 'rejected', price_low=low, price_high=high)
            self._log(db, approval['session_id'], 'review_quote', f'Coordinator {"approved" if approved else "declined"} {rules.estimate(low, high)}', started)
        return self.session(approval['session_id'])

    # Read models for the dashboard

    def session(self, session_id: str) -> dict[str, Any]:
        with self.lock:
            session = dict(self._session(self.db, session_id))
            session['turns'] = [dict(row) for row in self.db.execute('select who, text, clarity, at, latency_ms from turns where session_id = ? order by id', (session_id,))]
            session['events'] = [dict(row) for row in self.db.execute('select tool, detail, ms, status, at from events where session_id = ? order by id', (session_id,))]
        session['emergency'], session['assisted'] = bool(session['emergency']), bool(session['assisted'])
        session['details'] = json.loads(session['details'] or '{}')
        return session

    def sessions(self) -> list[dict[str, Any]]:
        with self.lock:
            ids = [row['id'] for row in self.db.execute('select id from sessions order by created desc limit 100')]
        return [self.session(session_id) for session_id in ids]

    def bookings(self) -> list[dict[str, Any]]:
        with self.lock:
            rows = [dict(row) for row in self.db.execute('select * from bookings order by created desc')]
            for row in rows:
                row['notices'] = [dict(item) for item in self.db.execute('select channel, to_phone, text, at from notices where booking_id = ? order by id', (row['id'],))]
        return rows

    def approvals(self) -> list[dict[str, Any]]:
        with self.lock:
            return [dict(row) for row in self.db.execute("select * from approvals where status = 'pending' order by id")]

    def events(self, limit: int = 200) -> list[dict[str, Any]]:
        with self.lock:
            return [dict(row) for row in self.db.execute('select * from events order by id desc limit ?', (limit,))]
