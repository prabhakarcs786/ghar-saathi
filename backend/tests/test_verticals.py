import pytest

from app import partners
from app.desk import Desk, Refused
from app.tools import DECLARATIONS, dispatch


@pytest.fixture
def desk() -> Desk:
    return Desk(':memory:')


def run_to_quote(desk: Desk, category: str, area: str = 'Indiranagar', **details) -> str:
    session_id = desk.start_session('Hinglish', area)['id']
    desk.classify_issue(session_id, f'Need {category}', category, **details)
    desk.check_duplicate(session_id)
    desk.find_providers(session_id)
    return session_id


def book(desk: Desk, session_id: str, slot: str) -> dict:
    draft = desk.propose_booking(session_id, slot)
    desk.add_turn(session_id, 'customer', 'Haan, confirm karo')
    desk.confirm_booking(session_id, draft['confirmation_token'])
    return draft


def test_a_restaurant_table_is_quoted_read_back_and_booked_with_its_details(desk: Desk):
    session_id = run_to_quote(desk, 'Restaurant table', party_size=4)
    quote = desk.get_quote(session_id)
    assert (quote['estimate'], quote['needs_approval']) == ('₹1,400 – ₹2,400', False)
    assert 'Today, 8:30 PM' in quote['slots']
    draft = book(desk, session_id, 'Today, 8:30 PM')
    assert draft['readback'] == 'Malgudi Mess (demo), table for 4, Today, 8:30 PM, Indiranagar, estimated bill ₹1,400 – ₹2,400.'
    [booking] = desk.bookings()
    assert (booking['service'], booking['provider'], booking['details'], booking['status']) == ('Restaurant table', 'Malgudi Mess (demo)', 'Table for 4', 'Booked')
    assert 'table for 4' in booking['notices'][0]['text']


def test_a_large_group_waits_for_a_manager(desk: Desk):
    session_id = run_to_quote(desk, 'Restaurant table', area='Koramangala', party_size=12)
    quote = desk.get_quote(session_id)
    assert quote['needs_approval']
    assert desk.session(session_id)['reason'] == 'Group of 12 needs manager approval'
    with pytest.raises(Refused):
        desk.propose_booking(session_id, 'Today, 8:30 PM')


def test_missing_details_are_asked_for_and_merged_when_given(desk: Desk):
    session_id = desk.start_session('English', 'Indiranagar')['id']
    first = desk.classify_issue(session_id, 'Book a table tonight', 'Restaurant table')
    assert first['category'] is None and 'party size' in first['next']
    assert desk.session(session_id)['phase'] == 'clarify'
    assert desk.classify_issue(session_id, 'For six people', 'Restaurant table', party_size=6)['category'] == 'Restaurant table'
    taxi = desk.start_session('English', 'Indiranagar')['id']
    desk.classify_issue(taxi, 'Need a cab to the airport', 'Cab', to_place='Kempegowda Airport')
    assert desk.classify_issue(taxi, 'From Indiranagar', 'Cab', from_place='Indiranagar')['category'] == 'Cab'
    assert desk.session(taxi)['details'] == {'from_place': 'Indiranagar', 'to_place': 'Kempegowda Airport'}


def test_a_cab_has_its_own_slots_and_fare(desk: Desk):
    session_id = run_to_quote(desk, 'Cab', from_place='Indiranagar', to_place='Kempegowda Airport')
    quote = desk.get_quote(session_id)
    assert quote['estimate'] == partners.estimate_cab('Indiranagar', 'Kempegowda Airport')
    with pytest.raises(Refused, match='Unavailable slot'):
        desk.propose_booking(session_id, 'Today, 5–6 PM')
    draft = book(desk, session_id, 'In 15 minutes')
    assert draft['readback'].startswith('Saathi Cabs (demo), Indiranagar → Kempegowda Airport, In 15 minutes')
    assert desk.bookings()[0]['details'] == 'Indiranagar → Kempegowda Airport'


def test_unknown_places_and_routes_are_refused_or_unavailable(desk: Desk):
    session_id = desk.start_session('English', 'Indiranagar')['id']
    with pytest.raises(Refused, match='Kempegowda Airport'):
        desk.classify_issue(session_id, 'Cab to Mysuru palace', 'Cab', from_place='Indiranagar', to_place='Mysuru Palace')
    bus = run_to_quote(desk, 'Bus', from_place='Bengaluru', to_place='Delhi', passengers=1)
    assert desk.session(bus)['phase'] == 'unavailable'
    with pytest.raises(Refused):
        desk.get_quote(bus)


def test_tickets_scale_with_passengers_and_expensive_ones_need_approval(desk: Desk):
    train = run_to_quote(desk, 'Train', from_place='Bengaluru', to_place='Chennai', passengers=2)
    assert desk.get_quote(train)['estimate'] == '₹900 – ₹2,500'
    draft = book(desk, train, 'Tomorrow, 6:00 AM departure')
    assert 'Bengaluru → Chennai · 2 passengers' in draft['readback'] and 'total fare' in draft['readback']
    flight = run_to_quote(desk, 'Flight', from_place='Bengaluru', to_place='Delhi', passengers=2)
    assert desk.get_quote(flight)['needs_approval']
    assert desk.session(flight)['reason'] == 'Ticket total exceeds ₹10,000'


def test_the_model_sees_every_vertical_and_can_pass_details(desk: Desk):
    [classify] = [item for item in DECLARATIONS if item['name'] == 'classify_issue']
    assert set(classify['parameters']['properties']['category']['enum']) == {'Plumbing', 'Electrical', 'AC service', 'Cleaning', 'Restaurant table', 'Cab', 'Train', 'Bus', 'Flight'}
    assert {'party_size', 'from_place', 'to_place', 'passengers'} <= set(classify['parameters']['properties'])
    session_id = desk.start_session('Tamil', 'HSR Layout')['id']
    result = dispatch(desk, session_id, 'classify_issue', {'description': 'Bus to Chennai', 'category': 'Bus', 'from_place': 'Bengaluru', 'to_place': 'Chennai', 'passengers': 3})
    assert result['category'] == 'Bus'
    assert desk.session(session_id)['details'] == {'from_place': 'Bengaluru', 'to_place': 'Chennai', 'passengers': 3}


def test_delhi_ncr_has_its_own_pros_restaurants_cabs_and_routes(desk: Desk):
    home = run_to_quote(desk, 'Plumbing', area='Gurugram')
    assert desk.session(home)['provider'] == 'Mohit Sharma'
    assert desk.get_quote(home)['estimate'] == '₹350 – ₹550'
    table = run_to_quote(desk, 'Restaurant table', area='Connaught Place', party_size=2)
    desk.get_quote(table)
    assert book(desk, table, 'Today, 8:30 PM')['readback'] == 'Chandni Dhaba (demo), table for 2, Today, 8:30 PM, Connaught Place, estimated bill ₹700 – ₹1,200.'
    cab = run_to_quote(desk, 'Cab', area='Noida', from_place='Noida', to_place='IGI Airport')
    assert desk.get_quote(cab)['estimate'] == partners.estimate_cab('Noida', 'IGI Airport')
    train = run_to_quote(desk, 'Train', area='Noida', from_place='Delhi', to_place='Jaipur', passengers=2)
    assert desk.get_quote(train)['estimate'] == '₹600 – ₹2,800'


def test_a_cab_stays_within_the_callers_region(desk: Desk):
    delhi = desk.start_session('Hindi', 'Connaught Place')['id']
    with pytest.raises(Refused, match='Demo cabs in Delhi NCR run between: Connaught Place'):
        desk.classify_issue(delhi, 'Cab to Kempegowda Airport', 'Cab', from_place='Connaught Place', to_place='Kempegowda Airport')
    bengaluru = desk.start_session('English', 'Indiranagar')['id']
    with pytest.raises(Refused, match='Bengaluru'):
        desk.classify_issue(bengaluru, 'Cab to IGI Airport', 'Cab', from_place='Indiranagar', to_place='IGI Airport')


def test_unsupported_areas_are_refused_and_the_caller_region_reaches_gemini(desk: Desk):
    from app.live import live_config
    with pytest.raises(Refused):
        desk.start_session('English', 'Andheri')
    instruction = live_config('Gurugram')['system_instruction']
    assert 'This caller is in Gurugram, Delhi NCR' in instruction and 'IGI Airport' in instruction and 'the origin is Delhi' in instruction
    assert 'Kempegowda Airport' not in instruction.split('This caller is in')[1]
