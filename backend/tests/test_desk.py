import pytest
from fastapi.testclient import TestClient

from app import rules
from app.desk import Desk, Refused
from app.main import create_app
from app.tools import DECLARATIONS, dispatch


class Clock:
    def __init__(self) -> None:
        self.now = 1_000_000

    def __call__(self) -> int:
        return self.now


@pytest.fixture
def clock() -> Clock:
    return Clock()


@pytest.fixture
def desk(clock: Clock) -> Desk:
    return Desk(':memory:', clock)


def drafted(desk: Desk, issue: str = 'Kitchen tap is leaking', language: str = 'English') -> str:
    session_id = desk.start_session(language, 'Indiranagar')['id']
    desk.add_turn(session_id, 'customer', issue)
    desk.classify_issue(session_id, issue)
    desk.check_duplicate(session_id)
    desk.find_providers(session_id)
    desk.get_quote(session_id)
    return session_id


def booked(desk: Desk, issue: str = 'Kitchen tap is leaking', slot: str = 'Today, 5–6 PM') -> str:
    session_id = drafted(desk, issue)
    token = desk.propose_booking(session_id, slot)['confirmation_token']
    desk.add_turn(session_id, 'customer', 'Haan, confirm karo')
    desk.confirm_booking(session_id, token)
    return session_id


def test_a_booking_needs_a_read_back_and_a_clear_spoken_yes_and_is_written_with_a_whatsapp_notice(desk: Desk):
    session_id = drafted(desk, 'Geyser leak ho raha hai', 'Hinglish')
    draft = desk.propose_booking(session_id, 'Today, 5–6 PM')
    assert draft['readback'] == 'Ravi Kumar, Today, 5–6 PM, Indiranagar, estimate ₹350 – ₹550.'
    with pytest.raises(Refused, match='not clearly said yes'):
        desk.confirm_booking(session_id, draft['confirmation_token'])
    desk.add_turn(session_id, 'customer', 'Haan, confirm karo')
    assert desk.confirm_booking(session_id, draft['confirmation_token'])['status'] == 'Booked'
    [booking] = desk.bookings()
    assert (booking['id'], booking['service'], booking['status'], booking['version'], booking['language']) == (session_id, 'Plumbing', 'Booked', 1, 'Hinglish')
    assert booking['notices'][0]['text'].startswith(f'GharSaathi: Booking {session_id} confirmed. Ravi Kumar, Today, 5–6 PM')
    tools = [event['tool'] for event in desk.session(session_id)['events']]
    assert tools == ['classify_issue', 'check_duplicate', 'find_providers', 'get_quote', 'propose_booking', 'confirm_booking', 'notify_customer', 'confirm_booking']
    assert desk.session(session_id)['events'][-3]['status'] == 'refused'


@pytest.mark.parametrize('answer, clarity', [('No, not yet', 1.0), ('Haan', 0.45), ('nahi nahi', 1.0)])
def test_a_negative_or_unclear_answer_never_books(desk: Desk, answer: str, clarity: float):
    session_id = drafted(desk)
    token = desk.propose_booking(session_id, 'Today, 5–6 PM')['confirmation_token']
    desk.add_turn(session_id, 'customer', answer, clarity)
    with pytest.raises(Refused):
        desk.confirm_booking(session_id, token)
    assert desk.bookings() == []


def test_tokens_are_single_use_bound_to_the_exact_draft_and_expire(desk: Desk, clock: Clock):
    session_id = drafted(desk)
    first = desk.propose_booking(session_id, 'Today, 5–6 PM')['confirmation_token']
    second = desk.propose_booking(session_id, 'Tomorrow, 9–10 AM')['confirmation_token']
    desk.add_turn(session_id, 'customer', 'yes')
    with pytest.raises(Refused, match='changed'):
        desk.confirm_booking(session_id, first)
    with pytest.raises(Refused, match='not valid'):
        desk.confirm_booking(session_id, 'made-up-token')
    clock.now += rules.TOKEN_TTL_MS + 1
    with pytest.raises(Refused, match='expired'):
        desk.confirm_booking(session_id, second)
    third = desk.propose_booking(session_id, 'Tomorrow, 9–10 AM')['confirmation_token']
    desk.add_turn(session_id, 'customer', 'yes')
    desk.confirm_booking(session_id, third)
    other = drafted(desk, 'Fan not working')
    desk.propose_booking(other, 'Today, 6–7 PM')
    desk.add_turn(other, 'customer', 'yes')
    with pytest.raises(Refused):
        desk.confirm_booking(other, third)
    with pytest.raises(Refused):
        desk.confirm_booking(session_id, third)


def test_steps_cannot_be_skipped_and_slots_must_be_offered(desk: Desk):
    session_id = desk.start_session('English', 'Indiranagar')['id']
    with pytest.raises(Refused):
        desk.propose_booking(session_id, 'Today, 5–6 PM')
    session_id = drafted(desk)
    with pytest.raises(Refused, match='Unavailable slot'):
        desk.propose_booking(session_id, 'Midnight')


def test_expensive_estimates_wait_for_a_coordinator_who_can_edit_the_price(desk: Desk):
    session_id = drafted(desk, 'My AC needs a new compressor')
    session = desk.session(session_id)
    assert (session['phase'], session['assisted'], session['price_low'], session['price_high']) == ('approval', True, 4500, 6000)
    with pytest.raises(Refused):
        desk.propose_booking(session_id, 'Today, 5–6 PM')
    [approval] = desk.approvals()
    with pytest.raises(Refused):
        desk.decide_approval(approval['id'], True, 6000, 5000)
    assert desk.decide_approval(approval['id'], True, 4200, 5200)['phase'] == 'drafting'
    assert 'estimate ₹4,200 – ₹5,200' in desk.propose_booking(session_id, 'Tomorrow, 2–3 PM')['readback']
    assert desk.approvals() == []


def test_emergencies_are_escalated_and_never_booked(desk: Desk):
    session_id = desk.start_session('English', 'Koramangala')['id']
    result = desk.classify_issue(session_id, 'I smell gas in the kitchen')
    assert result['emergency'] and 'safe place' in result['next']
    assert desk.session(session_id)['phase'] == 'escalated'
    with pytest.raises(Refused):
        desk.check_duplicate(session_id)


def test_a_repeat_request_within_two_hours_is_caught_and_can_be_kept_or_split(desk: Desk, clock: Clock):
    first = booked(desk)
    clock.now += 30 * 60_000
    again = desk.start_session('Hinglish', 'Indiranagar')['id']
    desk.classify_issue(again, 'Nal se paani leak ho raha hai')
    assert desk.check_duplicate(again)['duplicate_of'] == first
    assert desk.resolve_duplicate(again, True)['kept'] == first
    assert desk.session(again)['phase'] == 'merged'
    split = desk.start_session('English', 'Indiranagar')['id']
    desk.classify_issue(split, 'Bathroom pipe leak')
    desk.check_duplicate(split)
    desk.resolve_duplicate(split, False)
    assert desk.find_providers(split)['provider'] == 'Ravi Kumar'
    clock.now += 3 * 3600_000
    later = desk.start_session('English', 'Indiranagar')['id']
    desk.classify_issue(later, 'Tap leaking again')
    assert desk.check_duplicate(later)['duplicate_of'] is None


def test_reschedule_and_cancel_version_the_same_record_and_notify(desk: Desk):
    session_id = booked(desk)
    token = desk.propose_booking(session_id, 'Tomorrow, 9–10 AM')['confirmation_token']
    desk.add_turn(session_id, 'customer', 'Yes, that works')
    assert desk.confirm_booking(session_id, token)['status'] == 'Rescheduled'
    with pytest.raises(Refused, match='not asked to cancel'):
        desk.cancel_booking(session_id)
    desk.add_turn(session_id, 'customer', 'Please cancel it')
    desk.cancel_booking(session_id)
    [booking] = desk.bookings()
    assert (booking['status'], booking['version'], booking['slot']) == ('Cancelled', 3, 'Tomorrow, 9–10 AM')
    assert [notice['text'].split('. ')[0] for notice in booking['notices']] == [f'GharSaathi: Booking {session_id} confirmed', f'GharSaathi: Booking {session_id} rescheduled to Tomorrow, 9–10 AM with Ravi Kumar', f'GharSaathi: Booking {session_id} has been cancelled']


def test_desk_tools_cannot_confirm_change_or_cancel_a_partner_website_booking(desk: Desk):
    session_id = desk.start_session('English', 'Indiranagar')['id']
    desk.web_started(session_id, 'Uber', 'Book a cab', 'Cab')
    desk.web_review(session_id, 'Uber', '8 PM', 1, 300, 'Indiranagar', 'HSR Layout')
    for phase, message in [('review', 'Saathi’s browser'), ('confirmed', 'partner website')]:
        if phase == 'confirmed':
            desk.web_booked(session_id, 'Uber', 'UB-123456')
        desk.add_turn(session_id, 'customer', 'Please cancel it')
        with pytest.raises(Refused, match=message):
            desk.cancel_booking(session_id)
        with pytest.raises(Refused, match=message):
            desk.propose_booking(session_id, 'Tomorrow, 9–10 AM')
        desk.add_turn(session_id, 'customer', 'Yes')
        with pytest.raises(Refused, match=message):
            desk.confirm_booking(session_id, 'desk-token')
        assert desk.session(session_id)['phase'] == phase
    [booking] = desk.bookings()
    assert (booking['status'], booking['version'], booking['slot']) == ('Booked', 1, '8 PM')
    [notice] = booking['notices']
    assert 'UB-123456' in notice['text'] and 'Manage this booking on the partner website' in notice['text']


@pytest.mark.parametrize('words', ['No, not now. Do not book it.', "Don't book it", 'Rehne do, abhi nahi', 'Vendam, ippo venaam', 'Forget it'])
def test_declining_a_draft_in_everyday_words_cancels_it(desk: Desk, words: str):
    session_id = drafted(desk)
    desk.propose_booking(session_id, 'Today, 5–6 PM')
    desk.add_turn(session_id, 'customer', words)
    assert desk.cancel_booking(session_id)['cancelled']
    assert desk.bookings() == []


def test_a_soft_no_is_not_enough_to_cancel_a_confirmed_booking(desk: Desk):
    session_id = booked(desk)
    desk.add_turn(session_id, 'customer', 'Not now, rehne do')
    with pytest.raises(Refused, match='not asked to cancel'):
        desk.cancel_booking(session_id)
    assert desk.bookings()[0]['status'] == 'Booked'


def test_dispatch_turns_refusals_into_errors_the_model_can_explain(desk: Desk):
    session_id = desk.start_session('Tamil', 'HSR Layout')['id']
    assert {item['name'] for item in DECLARATIONS} == {'classify_issue', 'check_duplicate', 'resolve_duplicate', 'find_providers', 'get_quote', 'propose_booking', 'confirm_booking', 'cancel_booking', 'escalate_to_human'}
    assert 'error' in dispatch(desk, session_id, 'confirm_booking', {'confirmation_token': 'x'})
    assert 'error' in dispatch(desk, session_id, 'drop_tables', {})
    assert dispatch(desk, session_id, 'classify_issue', {'description': 'AC not cooling', 'category': 'AC service'})['category'] == 'AC service'


def test_api_serves_read_models_and_only_a_coordinator_can_decide(desk: Desk):
    session_id = drafted(desk, 'AC compressor needs replacing')
    client = TestClient(create_app(desk, coordinator_key='secret-key'))
    assert client.get('/api/health').json() == {'status': 'ok'}
    assert client.get(f'/api/sessions/{session_id}').json()['phase'] == 'approval'
    assert client.get('/api/sessions/GS-9999').status_code == 404
    [approval] = client.get('/api/approvals').json()
    url = f'/api/approvals/{approval["id"]}'
    assert client.post(url, json={'approved': True}).status_code == 401
    assert client.post(url, json={'approved': True}, headers={'X-Coordinator-Key': 'wrong'}).status_code == 401
    assert client.post(url, json={'approved': True, 'price_low': -5}, headers={'X-Coordinator-Key': 'secret-key'}).status_code == 422
    assert client.post(url, json={'approved': False}, headers={'X-Coordinator-Key': 'secret-key'}).json()['phase'] == 'rejected'
    assert client.post(url, json={'approved': True}, headers={'X-Coordinator-Key': 'secret-key'}).status_code == 404
    assert any(event['tool'] == 'review_quote' for event in client.get('/api/events').json())
    assert TestClient(create_app(desk, coordinator_key='')).post(url, json={'approved': True}).status_code == 503
