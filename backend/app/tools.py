"""Function declarations offered to Gemini, and the dispatcher that runs them on the booking desk."""
from typing import Any

from . import partners, rules
from .desk import Desk, NotFound, Refused

DECLARATIONS: list[dict[str, Any]] = [
    {'name': 'classify_issue', 'description': 'Classify the request as a home service, a restaurant table or travel, with any details already given. Call again with all details if more are needed.',
     'parameters': {'type': 'object', 'properties': {
         'description': {'type': 'string', 'description': 'The request in the customer’s own words, translated to English.'},
         'category': {'type': 'string', 'enum': list(rules.CATEGORIES)},
         'emergency': {'type': 'boolean', 'description': 'True for gas leaks, sparks, fire, flooding or any danger to people.'},
         'party_size': {'type': 'integer', 'description': 'Restaurant table: number of people.'},
         'from_place': {'type': 'string', 'description': f'Cab pickup place in the caller’s city, or travel origin city ({", ".join(partners.CITIES)}).'},
         'to_place': {'type': 'string', 'description': 'Cab drop place or travel destination city, from the same lists.'},
         'passengers': {'type': 'integer', 'description': 'Train, bus or flight: number of passengers.'}},
         'required': ['description']}},
    {'name': 'check_duplicate', 'description': 'Check for a recent booking for the same service. Call after classify_issue.', 'parameters': {'type': 'object', 'properties': {}}},
    {'name': 'resolve_duplicate', 'description': 'Record whether the customer says this is the same issue as the existing booking.',
     'parameters': {'type': 'object', 'properties': {'same_issue': {'type': 'boolean'}}, 'required': ['same_issue']}},
    {'name': 'find_providers', 'description': 'Find the partner who can serve this request. Call after check_duplicate finds no duplicate.', 'parameters': {'type': 'object', 'properties': {}}},
    {'name': 'get_quote', 'description': 'Get the price and the available slots. Some requests go to a coordinator first.', 'parameters': {'type': 'object', 'properties': {}}},
    {'name': 'propose_booking', 'description': 'Create or change a draft for one of the slots returned by get_quote, and get the read-back text and a single-use confirmation token.',
     'parameters': {'type': 'object', 'properties': {'slot': {'type': 'string', 'description': 'Exactly one of the slots returned by get_quote.'}}, 'required': ['slot']}},
    {'name': 'confirm_booking', 'description': 'Confirm the draft. Only after reading back the details and hearing a clear yes from the customer.',
     'parameters': {'type': 'object', 'properties': {'confirmation_token': {'type': 'string'}}, 'required': ['confirmation_token']}},
    {'name': 'cancel_booking', 'description': 'Cancel the draft or booking when the customer asks to cancel.', 'parameters': {'type': 'object', 'properties': {}}},
    {'name': 'escalate_to_human', 'description': 'Hand the call to a human coordinator when the request is unusual, unsafe or outside policy.',
     'parameters': {'type': 'object', 'properties': {'reason': {'type': 'string'}}, 'required': ['reason']}},
]


def dispatch(desk: Desk, session_id: str, name: str, args: dict[str, Any]) -> dict[str, Any]:
    """Runs one tool call. Refusals come back as an error the model can explain, never as an exception."""
    try:
        match name:
            case 'classify_issue':
                details = {'party_size': _count(args.get('party_size')), 'passengers': _count(args.get('passengers')),
                           'from_place': _text(args.get('from_place')), 'to_place': _text(args.get('to_place'))}
                return desk.classify_issue(session_id, str(args.get('description', ''))[:500], args.get('category'), bool(args.get('emergency', False)), **details)
            case 'check_duplicate':
                return desk.check_duplicate(session_id)
            case 'resolve_duplicate':
                return desk.resolve_duplicate(session_id, bool(args.get('same_issue')))
            case 'find_providers':
                return desk.find_providers(session_id)
            case 'get_quote':
                return desk.get_quote(session_id)
            case 'propose_booking':
                return desk.propose_booking(session_id, str(args.get('slot', '')))
            case 'confirm_booking':
                return desk.confirm_booking(session_id, str(args.get('confirmation_token', '')))
            case 'cancel_booking':
                return desk.cancel_booking(session_id)
            case 'escalate_to_human':
                return desk.escalate_to_human(session_id, str(args.get('reason', 'Customer asked for a person')))
            case _:
                return {'error': f'Unknown tool {name}.'}
    except (Refused, NotFound) as error:
        return {'error': str(error)}


def _count(value: Any) -> int | None:
    try:
        return int(value) if value is not None else None
    except (TypeError, ValueError):
        return None


def _text(value: Any) -> str | None:
    return str(value).strip()[:80] if value else None
