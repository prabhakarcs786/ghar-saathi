"""Business rules shared by every agent tool. Mirrors the rules of the browser demo in src/demo.ts."""
import re

LANGUAGES = ('English', 'Hindi', 'Hinglish', 'Tamil', 'Tanglish')
HOME_SERVICES = ('Plumbing', 'Electrical', 'AC service', 'Cleaning')
CATEGORIES = (*HOME_SERVICES, 'Restaurant table', 'Cab', 'Train', 'Bus', 'Flight')
REGIONS = {
    'Bengaluru': ('Indiranagar', 'Koramangala', 'HSR Layout'),
    'Delhi NCR': ('Connaught Place', 'Gurugram', 'Noida'),
}
AREAS = tuple(area for group in REGIONS.values() for area in group)
PROVIDERS = {
    'Bengaluru': {
        'Plumbing': ('Ravi Kumar', 350, 550),
        'Electrical': ('Meera Iyer', 300, 500),
        'AC service': ('Arun Prakash', 650, 950),
        'Cleaning': ('Lakshmi Devi', 650, 850),
    },
    'Delhi NCR': {
        'Plumbing': ('Mohit Sharma', 350, 550),
        'Electrical': ('Neha Gupta', 300, 500),
        'AC service': ('Imran Khan', 650, 950),
        'Cleaning': ('Sunita Devi', 650, 850),
    },
}
EXPENSIVE_ESTIMATE = (4500, 6000)
APPROVAL_LIMIT = 3000
DUPLICATE_WINDOW_MS = 2 * 3600_000
TOKEN_TTL_MS = 5 * 60_000
MAX_ESTIMATE = 100_000
# Below this speech-recognition clarity, a spoken yes is not accepted.
MIN_CLARITY = 0.6
# Demo customer; a real deployment would look this up from the caller's verified number.
CUSTOMER_PHONE = '+91 98•••• 4210'
TERMINAL = ('cancelled', 'rejected', 'merged', 'escalated', 'unavailable')

EMERGENCY = re.compile(r'gas leak|smell gas|gas smell|गैस लीक|கேஸ் கசிவு|\bspark(s|ing)?\b|flooding', re.I)
EXPENSIVE = re.compile(r'compressor|कंप्रेसर|கம்ப்ரசர்', re.I)
KEYWORDS = {
    'Plumbing': re.compile(r'geyser|plumb|\btap\b|leak|pipe|\bnal\b|नल|குழாய்', re.I),
    'Electrical': re.compile(r'electric|\bfan\b|socket|light|पंखा|மின்விசிறி', re.I),
    'AC service': re.compile(r'\bac\b|a/c|air condition|cooling|compressor|एसी|ஏசி', re.I),
    'Cleaning': re.compile(r'clean|bathroom|सफाई|சுத்தம்', re.I),
    'Restaurant table': re.compile(r'restaurant|\btable for\b|dinner|lunch|रेस्टोरेंट|உணவகம்', re.I),
    'Cab': re.compile(r'\bcab\b|taxi|\bride\b|कैब|கார்', re.I),
    'Train': re.compile(r'train|railway|ट्रेन|ரயில்', re.I),
    'Bus': re.compile(r'\bbus\b|பேருந்து', re.I),
    'Flight': re.compile(r'flight|\bplane\b|फ्लाइट|விமான', re.I),
}
AFFIRM = re.compile(r'\b(haan|haa|han|yes|yeah|yep|confirm|okay|ok|theek hai|thik hai|sari|seri|aamaa|aama|book it)\b|हाँ|हां|ठीक|ஆமாம்|சரி', re.I)
NEGATION = re.compile(r"\b(no|nahi|nahin|illa|don'?t|mat)\b|नहीं|இல்லை", re.I)
CANCEL = re.compile(r'\bcancel\b|nahi chahiye|mat bhejo|रद्द|வேண்டாம்|\bvendam\b|\bvenaam\b', re.I)
# Softer ways to turn down a draft; not enough to cancel a confirmed booking.
DECLINE = re.compile(r"\b(do not|don'?t) book\b|\bnot now\b|\bforget it\b|\bnever mind\b|abhi nahi|rehne do|mat karo|रहने दो|\bippo vendam\b|\bvenda\b|வேண்டா", re.I)


def slots() -> list[str]:
    return [f'Today, {hour}–{hour + 1} PM' for hour in range(1, 9)] + ['Tomorrow, 9–10 AM', 'Tomorrow, 2–3 PM']


def region(area: str) -> str:
    return next(name for name, group in REGIONS.items() if area in group)


def guess_category(text: str) -> str | None:
    return next((name for name, pattern in KEYWORDS.items() if pattern.search(text)), None)


def is_yes(words: str) -> bool:
    return bool(AFFIRM.search(words)) and not NEGATION.search(words)


def money(amount: int) -> str:
    digits = str(amount)
    head, tail = digits[:-3], digits[-3:]
    groups = []
    while len(head) > 2:
        groups.insert(0, head[-2:])
        head = head[:-2]
    return '₹' + ','.join([part for part in (head, *groups) if part] + [tail])


def estimate(low: int, high: int) -> str:
    return f'{money(low)} – {money(high)}'
