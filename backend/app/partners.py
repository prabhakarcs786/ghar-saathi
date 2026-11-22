"""Partner connectors: the systems that actually fulfil a booking, one per vertical.

Each class here is a demo stand-in. A real integration (a reservation system, a cab or ticketing
aggregator) replaces one class without changing the agent, the booking desk rules or the UI.
"""
import math
from dataclasses import dataclass
from typing import Any, Protocol

from . import rules


class InvalidDetails(ValueError):
    """A detail the partner cannot serve; the message lists what it can."""


@dataclass(frozen=True)
class Quote:
    low: int
    high: int
    approval: str | None = None


class Partner(Protocol):
    categories: tuple[str, ...]
    label: str  # how the price is spoken: "estimate", "estimated bill", "total fare"
    show_area: bool

    def required(self, category: str) -> dict[str, str]: ...
    def validate(self, category: str, area: str, details: dict[str, Any]) -> None: ...
    def match(self, category: str, area: str, details: dict[str, Any]) -> str | None: ...
    def quote(self, category: str, area: str, details: dict[str, Any], issue: str) -> Quote: ...
    def slots(self, category: str) -> list[str]: ...
    def describe(self, category: str, details: dict[str, Any]) -> str: ...


class HomeServices:
    categories = ('Plumbing', 'Electrical', 'AC service', 'Cleaning')
    label, show_area = 'estimate', True

    def required(self, category: str) -> dict[str, str]:
        return {}

    def validate(self, category: str, area: str, details: dict[str, Any]) -> None:
        pass

    def match(self, category: str, area: str, details: dict[str, Any]) -> str | None:
        return rules.PROVIDERS[rules.region(area)][category][0]

    def quote(self, category: str, area: str, details: dict[str, Any], issue: str) -> Quote:
        _, low, high = rules.PROVIDERS[rules.region(area)][category]
        if rules.EXPENSIVE.search(issue):
            low, high = rules.EXPENSIVE_ESTIMATE
        return Quote(low, high, f'Estimate exceeds {rules.money(rules.APPROVAL_LIMIT)}' if high > rules.APPROVAL_LIMIT else None)

    def slots(self, category: str) -> list[str]:
        return rules.slots()

    def describe(self, category: str, details: dict[str, Any]) -> str:
        return ''


class Restaurants:
    categories = ('Restaurant table',)
    label, show_area = 'estimated bill', True
    venues = {
        'Indiranagar': 'Malgudi Mess (demo)', 'Koramangala': 'Coastal Tiffin House (demo)', 'HSR Layout': 'Nandini Kitchen (demo)',
        'Connaught Place': 'Chandni Dhaba (demo)', 'Gurugram': 'Aravalli Kitchen (demo)', 'Noida': 'Yamuna Tiffin Co. (demo)',
    }
    per_person = (350, 600)
    max_party, approval_above = 30, 8

    def required(self, category: str) -> dict[str, str]:
        return {'party_size': 'party size'}

    def validate(self, category: str, area: str, details: dict[str, Any]) -> None:
        size = details.get('party_size')
        if size is not None and not 1 <= size <= self.max_party:
            raise InvalidDetails(f'Tables are for 1 to {self.max_party} people.')

    def match(self, category: str, area: str, details: dict[str, Any]) -> str | None:
        return self.venues.get(area)

    def quote(self, category: str, area: str, details: dict[str, Any], issue: str) -> Quote:
        size = details['party_size']
        return Quote(size * self.per_person[0], size * self.per_person[1], f'Group of {size} needs manager approval' if size > self.approval_above else None)

    def slots(self, category: str) -> list[str]:
        return ['Today, 7:30 PM', 'Today, 8:30 PM', 'Today, 9:30 PM', 'Tomorrow, 1:00 PM', 'Tomorrow, 8:00 PM']

    def describe(self, category: str, details: dict[str, Any]) -> str:
        return f'table for {details["party_size"]}'


# Cab places per region; a cab runs only within the caller's region.
PLACES = {
    'Bengaluru': {
        'Indiranagar': (12.9719, 77.6412), 'Koramangala': (12.9352, 77.6245), 'HSR Layout': (12.9116, 77.6474),
        'MG Road': (12.9756, 77.6066), 'Whitefield': (12.9698, 77.7500), 'Majestic (KSR Station)': (12.9767, 77.5713),
        'Kempegowda Airport': (13.1989, 77.7068),
    },
    'Delhi NCR': {
        'Connaught Place': (28.6315, 77.2167), 'Gurugram': (28.4950, 77.0895), 'Noida': (28.5708, 77.3261),
        'Saket': (28.5245, 77.2066), 'Karol Bagh': (28.6519, 77.1909), 'New Delhi Railway Station': (28.6430, 77.2194),
        'IGI Airport': (28.5562, 77.1000),
    },
}
ALL_PLACES = {name: point for group in PLACES.values() for name, point in group.items()}


def _road_km(start: str, end: str) -> float:
    (lat1, lon1), (lat2, lon2) = ALL_PLACES[start], ALL_PLACES[end]
    dx = (lon2 - lon1) * 111.3 * math.cos(math.radians((lat1 + lat2) / 2))
    dy = (lat2 - lat1) * 111.3
    # Roads are longer than the straight line; 1.35 is a typical city factor.
    return math.hypot(dx, dy) * 1.35


def _cab_fare(start: str, end: str) -> tuple[int, int]:
    base = 100 + 18 * _road_km(start, end)
    return round(base / 10) * 10, round(base * 1.25 / 10) * 10


def estimate_cab(start: str, end: str) -> str:
    return rules.estimate(*_cab_fare(start, end))


class Cabs:
    categories = ('Cab',)
    label, show_area = 'estimated fare', False

    def required(self, category: str) -> dict[str, str]:
        return {'from_place': 'pickup place', 'to_place': 'drop place'}

    def validate(self, category: str, area: str, details: dict[str, Any]) -> None:
        region = rules.region(area)
        for key in ('from_place', 'to_place'):
            if details.get(key) is not None and details[key] not in PLACES[region]:
                raise InvalidDetails(f'Demo cabs in {region} run between: {", ".join(PLACES[region])}.')
        if details.get('from_place') and details.get('from_place') == details.get('to_place'):
            raise InvalidDetails('Pickup and drop must be different places.')

    def match(self, category: str, area: str, details: dict[str, Any]) -> str | None:
        return 'Saathi Cabs (demo)'

    def quote(self, category: str, area: str, details: dict[str, Any], issue: str) -> Quote:
        return Quote(*_cab_fare(details['from_place'], details['to_place']))

    def slots(self, category: str) -> list[str]:
        return ['In 15 minutes', 'In 30 minutes', 'Today, 6:00 PM', 'Tomorrow, 5:00 AM', 'Tomorrow, 9:00 AM']

    def describe(self, category: str, details: dict[str, Any]) -> str:
        return f'{details["from_place"]} → {details["to_place"]}'


CITIES = ('Bengaluru', 'Chennai', 'Hyderabad', 'Mumbai', 'Delhi', 'Mysuru', 'Jaipur', 'Chandigarh', 'Lucknow', 'Agra')
# The city a ticket starts from when the customer names only a destination.
HOME_CITY = {'Bengaluru': 'Bengaluru', 'Delhi NCR': 'Delhi'}
# Per-passenger fare ranges for the demo routes; a missing pair means the route is not offered.
ROUTES = {
    'Train': {('Bengaluru', 'Chennai'): (450, 1250), ('Bengaluru', 'Mysuru'): (150, 600), ('Bengaluru', 'Hyderabad'): (650, 2200), ('Bengaluru', 'Mumbai'): (750, 2900), ('Bengaluru', 'Delhi'): (1300, 4800),
              ('Delhi', 'Mumbai'): (800, 3200), ('Delhi', 'Jaipur'): (300, 1400), ('Delhi', 'Chandigarh'): (250, 1200), ('Delhi', 'Lucknow'): (400, 1800), ('Delhi', 'Agra'): (150, 900)},
    'Bus': {('Bengaluru', 'Chennai'): (600, 1400), ('Bengaluru', 'Mysuru'): (250, 600), ('Bengaluru', 'Hyderabad'): (900, 1800), ('Bengaluru', 'Mumbai'): (1400, 2600),
            ('Delhi', 'Jaipur'): (500, 1200), ('Delhi', 'Chandigarh'): (450, 1100), ('Delhi', 'Lucknow'): (800, 1600), ('Delhi', 'Agra'): (350, 900)},
    'Flight': {('Bengaluru', 'Chennai'): (2500, 4800), ('Bengaluru', 'Hyderabad'): (2800, 5200), ('Bengaluru', 'Mumbai'): (3800, 7000), ('Bengaluru', 'Delhi'): (5500, 9000),
               ('Delhi', 'Mumbai'): (3500, 6800), ('Delhi', 'Lucknow'): (2500, 4800), ('Delhi', 'Chandigarh'): (2600, 5000), ('Delhi', 'Jaipur'): (2400, 4500)},
}
OPERATORS = {'Train': 'Saathi Rail partner (demo)', 'Bus': 'Saathi Bus Lines (demo)', 'Flight': 'Saathi Air partner (demo)'}
TICKET_APPROVAL = 10_000
MAX_PASSENGERS = 6


def _route(category: str, details: dict[str, Any]) -> tuple[int, int] | None:
    pair = (details['from_place'], details['to_place'])
    return ROUTES[category].get(pair) or ROUTES[category].get(pair[::-1])


class Tickets:
    categories = ('Train', 'Bus', 'Flight')
    label, show_area = 'total fare', False

    def required(self, category: str) -> dict[str, str]:
        return {'from_place': 'from city', 'to_place': 'destination city', 'passengers': 'number of passengers'}

    def validate(self, category: str, area: str, details: dict[str, Any]) -> None:
        for key in ('from_place', 'to_place'):
            if details.get(key) is not None and details[key] not in CITIES:
                raise InvalidDetails(f'Demo routes connect: {", ".join(CITIES)}.')
        if details.get('passengers') is not None and not 1 <= details['passengers'] <= MAX_PASSENGERS:
            raise InvalidDetails(f'Tickets are for 1 to {MAX_PASSENGERS} passengers.')
        if details.get('from_place') and details.get('from_place') == details.get('to_place'):
            raise InvalidDetails('From and destination must be different cities.')

    def match(self, category: str, area: str, details: dict[str, Any]) -> str | None:
        return OPERATORS[category] if _route(category, details) else None

    def quote(self, category: str, area: str, details: dict[str, Any], issue: str) -> Quote:
        low, high = _route(category, details)  # type: ignore[misc]
        count = details['passengers']
        total = (low * count, high * count)
        return Quote(*total, f'Ticket total exceeds {rules.money(TICKET_APPROVAL)}' if total[1] > TICKET_APPROVAL else None)

    def slots(self, category: str) -> list[str]:
        return ['Tomorrow, 6:00 AM departure', 'Tomorrow, 2:30 PM departure', 'Tomorrow, 10:15 PM departure', 'Day after tomorrow, 6:00 AM departure']

    def describe(self, category: str, details: dict[str, Any]) -> str:
        count = details['passengers']
        return f'{details["from_place"]} → {details["to_place"]} · {count} passenger{"s" if count > 1 else ""}'


PARTNERS: dict[str, Partner] = {category: partner for partner in (HomeServices(), Restaurants(), Cabs(), Tickets()) for category in partner.categories}


def for_category(category: str) -> Partner:
    return PARTNERS[category]
