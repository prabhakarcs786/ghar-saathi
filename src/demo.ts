export const languages = ['English', 'Hindi', 'Hinglish', 'Tamil', 'Tanglish'] as const
export type Language = typeof languages[number]
export type HomeService = 'Plumbing' | 'Electrical' | 'AC service' | 'Cleaning'
export type Ticket = 'Train' | 'Bus' | 'Flight'
type DemoCategory = HomeService | 'Restaurant table' | 'Cab' | Ticket
export type Category = DemoCategory | 'Home service'
export type Phase = 'listening' | 'matching' | 'pricing' | 'drafting' | 'review' | 'approval' | 'escalated' | 'clarify' | 'unavailable' | 'confirmed' | 'cancelled' | 'rejected' | 'duplicate' | 'verify' | 'merged'
export const homeServices: HomeService[] = ['Plumbing', 'Electrical', 'AC service', 'Cleaning']
export const categories: Category[] = [...homeServices, 'Restaurant table', 'Cab', 'Train', 'Bus', 'Flight']
export type Vertical = 'home' | 'dining' | 'travel'
export const verticalOf = (category?: Category): Vertical => category === 'Restaurant table' ? 'dining' : category === 'Cab' || isTicket(category) ? 'travel' : 'home'
const isTicket = (category?: Category): category is Ticket => category === 'Train' || category === 'Bus' || category === 'Flight'
export const areas = ['Indiranagar', 'Koramangala', 'HSR Layout', 'Connaught Place', 'Gurugram', 'Noida'] as const
export type Area = typeof areas[number]
export type Region = 'Bengaluru' | 'Delhi NCR'
export const regions: Region[] = ['Bengaluru', 'Delhi NCR']
export const regionOf = (area: Area): Region => area === 'Connaught Place' || area === 'Gurugram' || area === 'Noida' ? 'Delhi NCR' : 'Bengaluru'
// The city a ticket starts from when the customer names only a destination.
const homeCity: Record<Region, string> = { Bengaluru: 'Bengaluru', 'Delhi NCR': 'Delhi' }
export const slots = ['Today, 5–6 PM', 'Tomorrow, 9–10 AM', 'Tomorrow, 2–3 PM']
// The same demo partners, prices and slots as backend/app/partners.py.
const tableSlots = ['Today, 7:30 PM', 'Today, 8:30 PM', 'Today, 9:30 PM', 'Tomorrow, 1:00 PM', 'Tomorrow, 8:00 PM']
const cabSlots = ['In 15 minutes', 'In 30 minutes', 'Today, 6:00 PM', 'Tomorrow, 5:00 AM', 'Tomorrow, 9:00 AM']
const ticketSlots = ['Tomorrow, 6:00 AM departure', 'Tomorrow, 2:30 PM departure', 'Tomorrow, 10:15 PM departure', 'Day after tomorrow, 6:00 AM departure']
export const slotsFor = (category?: Category) => category === 'Restaurant table' ? tableSlots : category === 'Cab' ? cabSlots : isTicket(category) ? ticketSlots : slots
export const priceLabel = (category?: Category) => category === 'Restaurant table' ? 'Estimated bill' : category === 'Cab' ? 'Estimated fare' : isTicket(category) ? 'Total fare' : 'Estimate'
export const showsArea = (category?: Category) => verticalOf(category) !== 'travel'
// Quick-request presets: samples[language][index] is a request for presets[index].
export const presets: Category[] = [...homeServices, 'Restaurant table', 'Cab', 'Train', 'Flight']
export const samples: Record<Language, string[]> = {
  English: ['My kitchen tap is leaking.', 'My ceiling fan won’t start.', 'My AC needs a new compressor.', 'I need a bathroom deep clean.', 'Book a table for four tonight at 8:30.', 'I need a cab from Indiranagar to the airport.', 'Two train tickets from Bengaluru to Chennai tomorrow morning.', 'One flight ticket from Bengaluru to Delhi.'],
  Hindi: ['रसोई का नल टपक रहा है।', 'मेरा पंखा नहीं चल रहा है।', 'एसी का कंप्रेसर बदलना है।', 'बाथरूम की गहरी सफाई चाहिए।', 'आज रात साढ़े आठ बजे चार लोगों के लिए टेबल चाहिए।', 'इंदिरानगर से एयरपोर्ट के लिए कैब चाहिए।', 'कल सुबह बेंगलुरु से चेन्नई की दो ट्रेन टिकट चाहिए।', 'बेंगलुरु से दिल्ली की एक फ्लाइट टिकट चाहिए।'],
  Hinglish: ['Geyser leak ho raha hai, aaj shaam 6 baje… nahi nahi, 5 baje.', 'Ceiling fan chal nahi raha.', 'AC ka compressor badalna hai.', 'Bathroom ki deep cleaning chahiye.', 'Aaj raat saade aath baje chaar logon ke liye table chahiye.', 'Indiranagar se airport ke liye cab chahiye.', 'Kal subah Bengaluru se Chennai ki do train tickets chahiye.', 'Bengaluru se Delhi ki ek flight ticket chahiye.'],
  Tamil: ['சமையலறை குழாயில் தண்ணீர் கசிகிறது.', 'மின்விசிறி வேலை செய்யவில்லை.', 'ஏசி கம்ப்ரசர் மாற்ற வேண்டும்.', 'குளியலறையை சுத்தம் செய்ய வேண்டும்.', 'இன்று இரவு எட்டரை மணிக்கு நான்கு பேருக்கு டேபிள் வேண்டும்.', 'இந்திராநகரிலிருந்து ஏர்போர்ட்டுக்கு கேப் வேண்டும்.', 'நாளை காலை பெங்களூரிலிருந்து சென்னைக்கு இரண்டு ரயில் டிக்கெட் வேண்டும்.', 'பெங்களூரிலிருந்து டெல்லிக்கு ஒரு விமான டிக்கெட் வேண்டும்.'],
  Tanglish: ['Kitchen pipe-la thanni leak aagudhu.', 'Fan velai seiyala.', 'AC compressor maathanum.', 'Bathroom clean pannanum.', 'Inniku raathiri ettu manikku naalu perukku table venum.', 'Indiranagar-la irundhu airport-ku cab venum.', 'Naalai kaalai Bengaluru-la irundhu Chennai-ku rendu train ticket venum.', 'Bengaluru-la irundhu Delhi-ku oru flight ticket venum.'],
}
// Delhi NCR callers get travel presets that start from their own city (presets 5–7: cab, train, flight).
const delhiTravel: Record<Language, string[]> = {
  English: ['I need a cab from Connaught Place to the airport.', 'Two train tickets from Delhi to Jaipur tomorrow morning.', 'One flight ticket from Delhi to Mumbai.'],
  Hindi: ['कनॉट प्लेस से एयरपोर्ट के लिए कैब चाहिए।', 'कल सुबह दिल्ली से जयपुर की दो ट्रेन टिकट चाहिए।', 'दिल्ली से मुंबई की एक फ्लाइट टिकट चाहिए।'],
  Hinglish: ['Connaught Place se airport ke liye cab chahiye.', 'Kal subah Delhi se Jaipur ki do train tickets chahiye.', 'Delhi se Mumbai ki ek flight ticket chahiye.'],
  Tamil: ['கனாட் பிளேஸிலிருந்து ஏர்போர்ட்டுக்கு கேப் வேண்டும்.', 'நாளை காலை டெல்லியிலிருந்து ஜெய்ப்பூருக்கு இரண்டு ரயில் டிக்கெட் வேண்டும்.', 'டெல்லியிலிருந்து மும்பைக்கு ஒரு விமான டிக்கெட் வேண்டும்.'],
  Tanglish: ['Connaught Place-la irundhu airport-ku cab venum.', 'Naalai kaalai Delhi-la irundhu Jaipur-ku rendu train ticket venum.', 'Delhi-la irundhu Mumbai-ku oru flight ticket venum.'],
}
export const sampleFor = (language: Language, index: number, area: Area) => regionOf(area) === 'Delhi NCR' && index >= 5 ? delhiTravel[language][index - 5] : samples[language][index]
const providers: Record<Region, Record<HomeService, [string, number, number]>> = {
  Bengaluru: {
    Plumbing: ['Ravi Kumar', 350, 550], Electrical: ['Meera Iyer', 300, 500],
    'AC service': ['Arun Prakash', 650, 950], Cleaning: ['Lakshmi Devi', 650, 850],
  },
  'Delhi NCR': {
    Plumbing: ['Mohit Sharma', 350, 550], Electrical: ['Neha Gupta', 300, 500],
    'AC service': ['Imran Khan', 650, 950], Cleaning: ['Sunita Devi', 650, 850],
  },
}
const venues: Record<Area, string> = {
  Indiranagar: 'Malgudi Mess (demo)', Koramangala: 'Coastal Tiffin House (demo)', 'HSR Layout': 'Nandini Kitchen (demo)',
  'Connaught Place': 'Chandni Dhaba (demo)', Gurugram: 'Aravalli Kitchen (demo)', Noida: 'Yamuna Tiffin Co. (demo)',
}
const operators: Record<Ticket, string> = { Train: 'Saathi Rail partner (demo)', Bus: 'Saathi Bus Lines (demo)', Flight: 'Saathi Air partner (demo)' }
// Cab places per region; a cab runs only within the caller's region.
const places: Record<Region, [string, RegExp, number, number][]> = {
  Bengaluru: [
    ['Indiranagar', /indiranagar|इंदिरानगर|இந்திராநகர/i, 12.9719, 77.6412], ['Koramangala', /koramangala|कोरमंगला|கோரமங்கலா/i, 12.9352, 77.6245],
    ['HSR Layout', /\bhsr\b/i, 12.9116, 77.6474], ['MG Road', /m\.?g\.? road|एमजी रोड/i, 12.9756, 77.6066], ['Whitefield', /whitefield|व्हाइटफील्ड|வைட்ஃபீல்ட்/i, 12.9698, 77.75],
    ['Majestic (KSR Station)', /majestic|\bksr\b|मैजेस्टिक/i, 12.9767, 77.5713], ['Kempegowda Airport', /airport|एयरपोर्ट|हवाई अड्डा|ஏர்போர்ட்|விமான நிலைய/i, 13.1989, 77.7068],
  ],
  'Delhi NCR': [
    ['Connaught Place', /connaught|\bcp\b|कनॉट प्लेस|கனாட் பிளேஸ/i, 28.6315, 77.2167], ['Gurugram', /gurugram|gurgaon|गुरुग्राम|गुड़गांव|குருகிராம்/i, 28.4950, 77.0895],
    ['Noida', /noida|नोएडा|நொய்டா/i, 28.5708, 77.3261], ['Saket', /saket|साकेत/i, 28.5245, 77.2066], ['Karol Bagh', /karol bagh|करोल बाग/i, 28.6519, 77.1909],
    ['New Delhi Railway Station', /railway station|new delhi station|रेलवे स्टेशन/i, 28.6430, 77.2194], ['IGI Airport', /airport|\bigi\b|एयरपोर्ट|हवाई अड्डा|ஏர்போர்ட்|விமான நிலைய/i, 28.5562, 77.1],
  ],
}
const cities: [string, RegExp][] = [
  ['Bengaluru', /bengaluru|bangalore|बेंगलुरु|बैंगलोर|பெங்களூர/i], ['Chennai', /chennai|चेन्नई|சென்னை/i], ['Hyderabad', /hyderabad|हैदराबाद|ஹைதராபாத்/i],
  ['Mumbai', /mumbai|bombay|मुंबई|மும்பை/i], ['Delhi', /delhi|दिल्ली|டெல்லி/i], ['Mysuru', /mysuru|mysore|मैसूर|மைசூர்/i],
  ['Jaipur', /jaipur|जयपुर|ஜெய்ப்பூர/i], ['Chandigarh', /chandigarh|चंडीगढ़|சண்டிகர்/i], ['Lucknow', /lucknow|लखनऊ|லக்னோ/i], ['Agra', /\bagra\b|आगरा|ஆக்ரா/i],
]
// Per-passenger fare ranges; a missing pair means the route is not offered.
const routes: Record<Ticket, Record<string, [number, number]>> = {
  Train: { 'Bengaluru-Chennai': [450, 1250], 'Bengaluru-Mysuru': [150, 600], 'Bengaluru-Hyderabad': [650, 2200], 'Bengaluru-Mumbai': [750, 2900], 'Bengaluru-Delhi': [1300, 4800],
    'Delhi-Mumbai': [800, 3200], 'Delhi-Jaipur': [300, 1400], 'Delhi-Chandigarh': [250, 1200], 'Delhi-Lucknow': [400, 1800], 'Delhi-Agra': [150, 900] },
  Bus: { 'Bengaluru-Chennai': [600, 1400], 'Bengaluru-Mysuru': [250, 600], 'Bengaluru-Hyderabad': [900, 1800], 'Bengaluru-Mumbai': [1400, 2600],
    'Delhi-Jaipur': [500, 1200], 'Delhi-Chandigarh': [450, 1100], 'Delhi-Lucknow': [800, 1600], 'Delhi-Agra': [350, 900] },
  Flight: { 'Bengaluru-Chennai': [2500, 4800], 'Bengaluru-Hyderabad': [2800, 5200], 'Bengaluru-Mumbai': [3800, 7000], 'Bengaluru-Delhi': [5500, 9000],
    'Delhi-Mumbai': [3500, 6800], 'Delhi-Lucknow': [2500, 4800], 'Delhi-Chandigarh': [2600, 5000], 'Delhi-Jaipur': [2400, 4500] },
}
const route = (mode: Ticket, from: string, to: string) => routes[mode][`${from}-${to}`] ?? routes[mode][`${to}-${from}`]
function cabFare(from: string, to: string): [number, number] {
  const all = Object.values(places).flat()
  const [, , lat1, lon1] = all.find(place => place[0] === from)!, [, , lat2, lon2] = all.find(place => place[0] === to)!
  const km = Math.hypot((lon2 - lon1) * 111.3 * Math.cos((lat1 + lat2) / 2 * Math.PI / 180), (lat2 - lat1) * 111.3) * 1.35
  const base = 100 + 18 * km
  return [Math.round(base / 10) * 10, Math.round(base * 1.25 / 10) * 10]
}
export interface Details { party?: number; from?: string; to?: string; passengers?: number }
export function describe(category?: Category, details: Details = {}) {
  if (category === 'Restaurant table' && details.party) return `Table for ${details.party}`
  if (verticalOf(category) !== 'travel' || !details.from || !details.to) return ''
  return `${details.from} → ${details.to}${details.passengers ? ` · ${details.passengers} passenger${details.passengers > 1 ? 's' : ''}` : ''}`
}
const numberWords: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12,
  ek: 1, do: 2, teen: 3, chaar: 4, char: 4, paanch: 5, panch: 5, chhe: 6, saat: 7, aath: 8, nau: 9, das: 10,
  'एक': 1, 'दो': 2, 'तीन': 3, 'चार': 4, 'पांच': 5, 'पाँच': 5, 'छह': 6, 'सात': 7, 'आठ': 8, 'नौ': 9, 'दस': 10,
  oru: 1, rendu: 2, moonu: 3, naalu: 4, anju: 5, aaru: 6, ezhu: 7, ettu: 8, ombodhu: 9, pathu: 10,
  'ஒரு': 1, 'இரண்டு': 2, 'ரெண்டு': 2, 'மூன்று': 3, 'நான்கு': 4, 'நாலு': 4, 'ஐந்து': 5, 'ஆறு': 6, 'ஏழு': 7, 'எட்டு': 8, 'எட்டரை': 8, 'ஒன்பது': 9, 'பத்து': 10,
}
const words = (text: string) => text.toLowerCase().split(/[\s,.?!।…]+/).filter(Boolean)
const valueOf = (word: string) => /^\d{1,2}$/.test(word) ? Number(word) : numberWords[word]
// A number spoken next to "people", "passengers" or "tickets" (or after "for"); digits win over words like Hinglish "do".
function countIn(text: string) {
  const list = words(text), noun = /^(people|persons|guests|log|लोग|पेर|पेर्सन|பேர|per|passengers?|tickets?|टिकट|டிக்கெட்|seats?)/
  const counted = (index: number) => list[index - 1] === 'for' || list.slice(index + 1, index + 3).some(word => noun.test(word))
  const at = [list.findIndex((word, index) => /^\d{1,2}$/.test(word) && counted(index)), list.findIndex((word, index) => numberWords[word] !== undefined && counted(index))].find(index => index >= 0)
  return at === undefined ? undefined : valueOf(list[at])
}
function hourIn(text: string) {
  const corrected = findCorrection(text)?.to
  if (corrected) return Number(corrected)
  const digits = text.match(/\b(\d{1,2})(?::\d{2}|\s*(?:pm|am|p\.m\.|baje|बजे|மணி|o'?clock))/i)
  if (digits) return Number(digits[1])
  const list = words(text), at = list.findIndex((word, index) => valueOf(word) !== undefined && /^(baje|बजे|மணி|mani|o'?clock|pm)/.test(list[index + 1] ?? ''))
  return at >= 0 ? valueOf(list[at]) : undefined
}
const tomorrow = /\b(tomorrow|kal|naalai)\b|நாளை|कल/i
const ordered = <T extends [string, RegExp, ...unknown[]]>(list: T[], text: string) => list.map(item => ({ name: item[0], at: text.search(item[1]) })).filter(item => item.at >= 0).sort((left, right) => left.at - right.at).map(item => item.name)
export function detailsFrom(category: Category, text: string, area: Area): Details {
  if (category === 'Restaurant table') return { party: countIn(text) }
  const found = category === 'Cab' ? ordered(places[regionOf(area)], text) : ordered(cities, text)
  const home = category === 'Cab' ? area : homeCity[regionOf(area)]
  const [from, to] = found.length >= 2 ? found : found.length === 1 && found[0] !== home ? [home, found[0]] : []
  return category === 'Cab' ? { from, to } : { from, to, passengers: countIn(text) }
}
// The demo slot a request asks for, or undefined when it names no time.
function slotIn(category: Category | undefined, text: string) {
  if (verticalOf(category) === 'home') return slotFrom(text)
  const hour = hourIn(text), later = tomorrow.test(text)
  const period = /night|raat|raathiri|இரவு|रात/i.test(text) ? 'night' : /afternoon|dopahar|madhiyam|மதியம்|दोपहर/i.test(text) ? 'afternoon' : /morning|subah|kaalai|காலை|सुबह/i.test(text) ? 'morning' : /evening|shaam|maalai|மாலை|शाम/i.test(text) ? 'evening' : undefined
  if (hour === undefined && !later && !period && !/minute|half an hour/i.test(text)) return undefined
  if (category === 'Restaurant table') return later ? (hour === 1 || period === 'afternoon' ? tableSlots[3] : tableSlots[4]) : tableSlots.find(slot => slot.startsWith(`Today, ${hour}:`)) ?? tableSlots[0]
  if (category === 'Cab') return later ? (hour === 5 ? cabSlots[3] : cabSlots[4]) : /30 minute|half an hour/i.test(text) ? cabSlots[1] : hour === 6 || period === 'evening' ? cabSlots[2] : cabSlots[0]
  return period === 'night' ? ticketSlots[2] : period === 'afternoon' ? ticketSlots[1] : ticketSlots[0]
}
export interface Trace { at: number; tool: string; detail: string; ms: number; status: 'done' | 'hold' }
export interface Caption { who: 'You' | 'Saathi'; text: string; at: number; lang?: Language; confidence?: number; clarity?: number; correction?: Correction; interrupted?: boolean; ms?: number }
export interface Correction { from: string; to: string }
export interface Session {
  id: string; language: Language; area: Area; request: string; start: number; phase: Phase;
  category?: Category; provider?: string; price?: [number, number]; slot: string; ended?: number;
  assisted: boolean; emergency: boolean; reason?: string; latency?: number; trace: Trace[]; captions: Caption[];
  clarity?: number; duplicateOf?: string; verify?: 'time'; details?: Details;
  // Set when the session lives on the backend and is driven by Gemini Live, not by this simulation.
  source?: 'gemini';
}
// Below this speech-recognition confidence, Saathi re-checks details instead of acting on them.
export const unclear = (clarity = 1) => clarity < 0.6
export const phaseLabel: Record<Phase, string> = {
  listening: 'Listening', matching: 'Matching', pricing: 'Quoting', drafting: 'Preparing draft', review: 'Awaiting confirmation',
  approval: 'Needs approval', escalated: 'Coordinator handoff', clarify: 'Needs detail', unavailable: 'Unavailable', confirmed: 'Confirmed', cancelled: 'Cancelled', rejected: 'Declined',
  duplicate: 'Possible duplicate', verify: 'Checking detail', merged: 'Kept existing',
}
export const progressing = (phase: Phase) => ['listening', 'matching', 'pricing', 'drafting'].includes(phase)
export const money = (amount: number) => `₹${amount.toLocaleString('en-IN')}`
export const quote = (session: Session) => session.price ? session.price.map(money).join(' – ') : 'Pending quote'
export function createSession(id: string, request: string, language: Language, area: Area, now = Date.now(), clarity = 1): Session {
  const heard = detectLanguage(request)
  const spoken = heard.confidence >= 0.75 ? heard.language : language
  return { id, request, language: spoken, area, start: now, phase: 'listening', slot: slotFrom(request) ?? slots[0], assisted: false, emergency: false, trace: [], captions: [caption(request, now, clarity, heard)], clarity }
}
const hinglishWords = /\b(hai|hain|ho|raha|rahi|rahe|kar|karo|karna|kardo|nahi|nahin|chahiye|bhaiya|bhai|aaj|kal|shaam|subah|baje|ka|ki|ke|mera|meri|mujhe|badalna|chal|haan|bhej|bhejo|jaldi|theek)\b/gi
const tanglishWords = /\b\w+(anum|udhu|iyala|eengala|eenga)\b|\b\w+-la\b|\b(thanni|velai|illa|venum|inniku|naalai|enna|sari|seri|aamaa|aama|romba|konjam|vandhu)\b/gi
export function detectLanguage(text: string): { language: Language; confidence: number } {
  if (/[\u0B80-\u0BFF]/.test(text)) return { language: 'Tamil', confidence: 0.95 }
  if (/[\u0900-\u097F]/.test(text)) return { language: 'Hindi', confidence: 0.95 }
  const hindi = text.match(hinglishWords)?.length ?? 0, tamil = text.match(tanglishWords)?.length ?? 0
  if (!hindi && !tamil) return { language: 'English', confidence: 0.7 }
  return { language: tamil > hindi ? 'Tanglish' : 'Hinglish', confidence: Math.min(0.95, 0.65 + 0.1 * Math.max(hindi, tamil)) }
}
export function findCorrection(text: string): Correction | undefined {
  const match = text.match(/(\d{1,2})\s*(?:baje|pm|am|o'?clock|மணி|बजे)?[^\d]{0,40}?\b(?:nahi nahi|nahi|no wait|no no|actually|sorry|illa illa|illa)\b[\s,.…]*(\d{1,2})/i)
  return match ? { from: match[1], to: match[2] } : undefined
}
function slotFrom(text: string) {
  if (/\b(tomorrow|kal|naalai)\b|நாளை|कल/i.test(text)) return /afternoon|evening|dopahar|shaam|மாலை|शाम/i.test(text) ? slots[2] : slots[1]
  const hour = Number(findCorrection(text)?.to ?? text.match(/\b(\d{1,2})\s*(?:baje|pm|p\.m\.|o'?clock|மணி|बजे)/i)?.[1])
  return hour >= 1 && hour <= 11 ? `Today, ${hour}–${hour + 1} PM` : undefined
}
function caption(text: string, at: number, clarity = 1, heard = detectLanguage(text)): Caption {
  return { who: 'You', text, at, lang: heard.language, confidence: heard.confidence, clarity: clarity < 1 ? clarity : undefined, correction: findCorrection(text) }
}
export function turnLatency(captions: Caption[], index: number) {
  if (captions[index]?.who !== 'Saathi') return undefined
  if (captions[index].ms !== undefined) return captions[index].ms
  if (captions[index - 1]?.who !== 'You') return undefined
  return captions[index].at - captions[index - 1].at
}
export function interrupt(session: Session): Session {
  const last = session.captions.at(-1)
  if (!last || last.who !== 'Saathi' || last.interrupted) return session
  return { ...session, captions: [...session.captions.slice(0, -1), { ...last, interrupted: true }] }
}
const said = (session: Session, text: string, at: number): Session => ({ ...session, captions: [...session.captions, { who: 'Saathi', text, at }] })
const ack: Record<Language, string> = { English: 'Got it — finding someone near you.', Hindi: 'समझ गया — आपके पास किसी को ढूँढ रहा हूँ।', Hinglish: 'Samajh gaya — aapke paas kisi ko dhoondh raha hoon.', Tamil: 'புரிந்தது — உங்களுக்கு அருகில் ஒருவரைத் தேடுகிறேன்.', Tanglish: 'Purinjiduchu — unga area-la oruthara thedaren.' }
const ackBooking: Record<Language, string> = { English: 'Got it — checking availability.', Hindi: 'समझ गया — उपलब्धता देख रहा हूँ।', Hinglish: 'Samajh gaya — availability check kar raha hoon.', Tamil: 'புரிந்தது — இடம் இருக்கிறதா என்று பார்க்கிறேன்.', Tanglish: 'Purinjiduchu — availability check panren.' }
const nudge: Record<Language, string> = { English: 'Say yes to confirm, or tell me what to change.', Hindi: 'पक्का करने के लिए हाँ कहिए, या बताइए क्या बदलना है।', Hinglish: 'Confirm karne ke liye haan boliye, ya bataiye kya badalna hai.', Tamil: 'உறுதி செய்ய ஆமாம் என்று சொல்லுங்கள், அல்லது என்ன மாற்ற வேண்டும் என்று சொல்லுங்கள்.', Tanglish: 'Confirm panna aamaa sollunga, illa enna maathanum nu sollunga.' }
const hold: Record<Language, string> = { English: 'One moment — still working on it.', Hindi: 'एक पल — अभी देख रहा हूँ।', Hinglish: 'Ek second — abhi check kar raha hoon.', Tamil: 'ஒரு நிமிடம் — இன்னும் பார்த்துக்கொண்டிருக்கிறேன்.', Tanglish: 'Oru nimisham — innum check pannitu irukken.' }
const cancelIntent = /\bcancel\b|nahi chahiye|mat bhejo|रद्द|வேண்டாம்|\bvendam\b|\bvenaam\b/i
const confirmIntent = /\b(haan|haa|han|yes|yeah|yep|confirm|okay|ok|theek hai|thik hai|sari|seri|aamaa|aama|book it)\b|हाँ|हां|ठीक|ஆமாம்|சரி/i
const negation = /\b(no|nahi|nahin|illa|don'?t|mat)\b|नहीं|இல்லை/i
const sameIntent = /\b(same|wahi|vahi|adhe|adhey)\b|वही|அதே/i
const separateIntent = /\b(different|another|new|separate|alag|naya|nayi|doosra|dusra|vera|veru)\b|अलग|नया|வேற/i
const duplicateAsk: Record<Language, (id: string, category: string, slot: string) => string> = {
  English: (id, category, slot) => `You already have a ${category} visit booked (${id}, ${slot}). Is this the same issue?`,
  Hindi: (id, category, slot) => `आपकी ${category} बुकिंग पहले से है (${id}, ${slot})। क्या यह वही समस्या है?`,
  Hinglish: (id, category, slot) => `Aapki ${category} booking pehle se hai (${id}, ${slot}). Kya yeh wahi problem hai?`,
  Tamil: (id, category, slot) => `உங்களுக்கு ஏற்கனவே ${category} முன்பதிவு உள்ளது (${id}, ${slot}). இது அதே பிரச்சனையா?`,
  Tanglish: (id, category, slot) => `Unga ${category} booking already irukku (${id}, ${slot}). Idhu adhe problem-aa?`,
}
const kept: Record<Language, (id: string) => string> = {
  English: id => `Okay — I’ll keep your existing booking ${id}. No new visit was booked.`,
  Hindi: id => `ठीक है — आपकी बुकिंग ${id} ही रहेगी। नया विज़िट बुक नहीं किया।`,
  Hinglish: id => `Theek hai — aapki booking ${id} hi rahegi. Naya visit book nahi kiya.`,
  Tamil: id => `சரி — உங்கள் முன்பதிவு ${id} அப்படியே இருக்கும். புதிய வருகை பதிவு செய்யப்படவில்லை.`,
  Tanglish: id => `Sari — unga booking ${id} apdiye irukkum. Pudhu visit book pannala.`,
}
const separate: Record<Language, string> = { English: 'Got it — booking a separate visit.', Hindi: 'ठीक है — अलग विज़िट बुक कर रहा हूँ।', Hinglish: 'Theek hai — alag visit book kar raha hoon.', Tamil: 'சரி — தனி வருகையை பதிவு செய்கிறேன்.', Tanglish: 'Sari — thani visit book panren.' }
const verifyAsk: Record<Language, (slot: string) => string> = {
  English: slot => `It was noisy — did you say ${slot}?`,
  Hindi: slot => `थोड़ा शोर था — क्या आपने ${slot} कहा?`,
  Hinglish: slot => `Thoda noise tha — kya aapne ${slot} bola?`,
  Tamil: slot => `கொஞ்சம் சத்தமாக இருந்தது — நீங்கள் ${slot} என்று சொன்னீர்களா?`,
  Tanglish: slot => `Konjam noise irundhuchu — neenga ${slot} sonneengala?`,
}
const repeatAsk: Record<Language, string> = { English: 'Sorry, the line was noisy — what needs fixing?', Hindi: 'माफ़ कीजिए, आवाज़ साफ़ नहीं आई — क्या ठीक करवाना है?', Hinglish: 'Sorry, awaaz saaf nahi aayi — kya theek karwana hai?', Tamil: 'மன்னிக்கவும், சத்தமாக இருந்தது — எதை சரி செய்ய வேண்டும்?', Tanglish: 'Sorry, sound clear-aa illa — enna sari pannanum?' }
const yes = (text: string, clarity: number) => confirmIntent.test(text) && !negation.test(text) && !unclear(clarity)
// Routes a spoken or typed follow-up within a session; null means it starts a new request.
export function reply(session: Session, text: string, now = Date.now(), clarity = 1): Session | null {
  const heard = { ...session, captions: [...session.captions, caption(text, now, clarity)] }
  if (cancelIntent.test(text) && !['cancelled', 'rejected', 'merged'].includes(session.phase)) return cancel(heard, now)
  const slot = slotIn(session.category, text)
  if (session.phase === 'review') {
    if (yes(text, clarity)) return confirm(heard, now)
    return slot ? redraft(heard, slot, now) : said(heard, nudge[session.language], now)
  }
  if (session.phase === 'verify') {
    if (slot) return redraft(heard, slot, now)
    if (!yes(text, clarity)) return said(heard, verifyAsk[session.language](session.slot), now)
    return record({ ...heard, verify: undefined }, { phase: 'review' }, 'confirm_field', `Customer confirmed ${session.slot}`, 22, now, readback(session))
  }
  if (session.phase === 'duplicate' && session.duplicateOf) {
    if (separateIntent.test(text) || negation.test(text)) return record(heard, { phase: 'matching' }, 'check_duplicate', 'Customer reports a separate issue', 18, now, separate[session.language])
    if ((sameIntent.test(text) || yes(text, clarity)) && !unclear(clarity)) return record(heard, { phase: 'merged', ended: now }, 'check_duplicate', `Kept existing booking ${session.duplicateOf}`, 18, now, kept[session.language](session.duplicateOf))
    return said(heard, session.captions.filter(item => item.who === 'Saathi').at(-1)?.text ?? nudge[session.language], now)
  }
  if (session.phase === 'confirmed' && slot) return redraft(heard, slot, now)
  if (session.phase === 'clarify') return { ...heard, phase: 'listening', request: `${session.request}. ${text}` }
  if (session.phase === 'approval' || progressing(session.phase)) return said(heard, hold[session.language], now)
  return null
}
function record(session: Session, changes: Partial<Session>, tool: string, detail: string, ms: number, now: number, speech?: string, held = false): Session {
  return { ...session, ...changes, trace: [...session.trace, { at: now, tool, detail, ms, status: held ? 'hold' : 'done' }], captions: speech ? [...session.captions, { who: 'Saathi', text: speech, at: now }] : session.captions }
}
export function readback(session: Session) {
  const price = verticalOf(session.category) === 'home' ? quote(session) : `${priceLabel(session.category).toLowerCase()} ${quote(session)}`
  const details = [session.provider, describe(session.category, session.details), showsArea(session.category) ? session.area : '', session.slot, price].filter(Boolean).join(' · ')
  const question: Record<Language, string> = { English: 'Shall I confirm this booking?', Hindi: 'क्या मैं बुकिंग पक्की कर दूँ?', Hinglish: 'Kya main booking confirm kar doon?', Tamil: 'முன்பதிவை உறுதி செய்யலாமா?', Tanglish: 'Booking confirm pannalama?' }
  return `${details}. ${question[session.language]}`
}
export function advance(session: Session, now = Date.now(), others: Session[] = []): Session {
  if (session.category === 'Home service') return session // Generic partner sessions advance on the backend.
  const text = session.request.toLowerCase()
  if (session.phase === 'listening') {
    if (/gas leak|smell gas|gas smell|गैस लीक|கேஸ் கசிவு|sparks|sparking|flooding/.test(text)) {
      const detail = 'Emergency request routed to a coordinator.'
      return record(session, { phase: 'escalated', assisted: true, emergency: true, reason: detail, latency: 360 }, 'escalate_to_human', detail, 84, now, 'Move to a safe location. For immediate danger, contact local emergency services. This preview cannot dispatch help.', true)
    }
    const category = presets.find((_, index) => Object.values(samples).some(group => group[index].toLowerCase() === text)) ?? categoryIn(text)
    if (!category) return record(session, { phase: 'clarify', latency: 380 }, 'classify_issue', 'One more detail needed', 62, now, unclear(session.clarity) ? repeatAsk[session.language] : 'What would you like to book: a home service, a restaurant table, or a cab, train, bus or flight?', true)
    const details = verticalOf(category) === 'home' ? undefined : detailsFrom(category, session.request, session.area)
    const missing = details && missingDetail(category, details, session.area)
    if (missing) return record(session, { category, details, phase: 'clarify', latency: 380 }, 'classify_issue', `${category} · one more detail needed`, 62, now, missing, true)
    const prior = others.find(item => item.id !== session.id && item.category === category && describe(item.category, item.details) === describe(category, details) && item.phase === 'confirmed' && session.start >= item.start && session.start - item.start < 2 * 3600_000)
    if (prior) return record(session, { category, details, phase: 'duplicate', duplicateOf: prior.id, latency: 360 }, 'check_duplicate', `Matches ${prior.id} · ${prior.slot}`, 41, now, duplicateAsk[session.language](prior.id, category, prior.slot), true)
    const asked = slotIn(category, session.request)
    const verify = unclear(session.clarity) && asked ? 'time' as const : undefined
    const slot = verticalOf(category) === 'home' ? session.slot : asked ?? slotsFor(category)[0]
    return record(said(session, (details ? ackBooking : ack)[session.language], now), { category, details, slot, phase: 'matching', verify, latency: 340 + (session.request.length * 13) % 150 }, 'classify_issue', `${category} · ${verify ? 'time unclear' : describe(category, details) || 'routine request'}`, 68, now)
  }
  if (session.phase === 'matching' && session.category) {
    if (/out of area|no provider|outside bengaluru/i.test(text)) return record(session, { phase: 'unavailable', reason: 'Outside the demo service area' }, 'find_providers', 'No local match', 103, now, 'No provider is available for this request. Try one of our demo service areas in Bengaluru or Delhi NCR.', true)
    const provider = providerFor(session.category, session.area, session.details)
    if (!provider) {
      const reason = `No demo ${session.category.toLowerCase()} route between ${session.details?.from} and ${session.details?.to}`
      return record(session, { phase: 'unavailable', reason }, 'find_providers', reason, 103, now, `${reason}. Demo routes run from Bengaluru and Delhi.`, true)
    }
    return record(session, { phase: 'pricing', provider }, 'find_providers', `${provider} · ${showsArea(session.category) ? session.area : describe(session.category, session.details)}`, 124, now)
  }
  if (session.phase === 'pricing' && session.category) {
    const [price, reason] = priceFor(session.category, session.details ?? {}, text, session.area)
    return record(session, { price, phase: reason ? 'approval' : 'drafting', assisted: !!reason, reason }, 'get_quote', `${price.map(money).join(' – ')}${reason ? ' · approval required' : ''}`, 92, now, reason ? `I’m checking this ${verticalOf(session.category) === 'home' ? 'estimate' : 'booking'} with a coordinator before preparing your draft.` : undefined, !!reason)
  }
  if (session.phase === 'drafting' && session.verify === 'time') return record(session, { phase: 'verify' }, 'confirm_field', 'Time unclear · asking again', 30, now, verifyAsk[session.language](session.slot), true)
  if (session.phase === 'drafting') return record(session, { phase: 'review' }, 'propose_booking', 'Draft ready for customer read-back', 58, now, readback(session))
  return session
}
export function decide(session: Session, approved: boolean, price = session.price, now = Date.now()) {
  if (session.phase !== 'approval' || !price || price[0] <= 0 || price[1] < price[0]) return session
  return record(session, { phase: approved ? 'drafting' : 'rejected', price, ended: approved ? undefined : now }, 'review_quote', approved ? 'Coordinator approved estimate' : 'Coordinator declined estimate', 0, now, approved ? 'The coordinator approved your estimate.' : 'The estimate was declined. No booking was made.')
}
export function confirm(session: Session, now = Date.now()) {
  if (session.phase !== 'review') return session
  const booked = record(session, { phase: 'confirmed', ended: now }, 'confirm_booking', `Demo booking ${session.id} confirmed`, 74, now, `Booking ${session.id} is confirmed for ${session.slot} in this demo.`)
  return traced(booked, 'notify_customer', `WhatsApp confirmation to ${customerPhone}`, 112, now)
}
export function cancel(session: Session, now = Date.now()) {
  if (['cancelled', 'rejected'].includes(session.phase)) return session
  const closed = record(session, { phase: 'cancelled', ended: now }, 'cancel_booking', 'Cancelled by customer', 46, now, `Cancelled. ${nothingBooked(session.category)}`)
  return session.phase === 'confirmed' ? traced(closed, 'notify_customer', `WhatsApp cancellation to ${customerPhone}`, 108, now) : closed
}
const traced = (session: Session, tool: string, detail: string, ms: number, at: number): Session => ({ ...session, trace: [...session.trace, { at, tool, detail, ms, status: 'done' }] })
const nothingBooked = (category?: Category) => verticalOf(category) === 'home' ? 'No visit is scheduled.' : 'Nothing is booked now.'
function categoryIn(text: string): Category | undefined {
  // Travel and dining first: "flight" contains "light", and a cab to the airport mentions விமான (plane).
  if (/\bcab\b|taxi|कैब|टैक्सी|கேப்|டாக்ஸி/.test(text)) return 'Cab'
  if (/restaurant|\btable\b|dinner|lunch|टेबल|रेस्टोरेंट|டேபிள்|உணவகம்/.test(text)) return 'Restaurant table'
  if (/train|\brail|ट्रेन|ரயில்/.test(text)) return 'Train'
  if (/\bbus\b|பேருந்து/.test(text)) return 'Bus'
  if (/flight|plane|फ्लाइट|हवाई जहाज|விமான/.test(text)) return 'Flight'
  if (/geyser|plumb|tap\b|leak|pipe|nal\b|नल|குழாய்/.test(text)) return 'Plumbing'
  if (/electric|fan|socket|light|पंखा|மின்விசிறி/.test(text)) return 'Electrical'
  if (/\bac\b|a\/c|air condition|cooling|compressor|एसी|ஏசி/.test(text)) return 'AC service'
  if (/clean|bathroom|सफाई|சுத்தம்/.test(text)) return 'Cleaning'
  return undefined
}
function missingDetail(category: Category, details: Details, area: Area) {
  if (category === 'Restaurant table') return !details.party ? 'How many people is the table for?' : details.party > 30 ? 'Tables are for 1 to 30 people. How many people?' : undefined
  if (!details.from || !details.to) return category === 'Cab' ? `Where should the cab pick you up, and where to? Demo places in ${regionOf(area)}: ${places[regionOf(area)].map(place => place[0]).join(', ')}.` : `Which cities are you travelling between? Demo routes connect ${cities.map(city => city[0]).join(', ')}.`
  if (category !== 'Cab' && !details.passengers) return 'How many passengers?'
  if (category !== 'Cab' && details.passengers! > 6) return 'Tickets are for 1 to 6 passengers. How many passengers?'
  return undefined
}
function providerFor(category: DemoCategory, area: Area, details: Details = {}) {
  if (category === 'Restaurant table') return venues[area]
  if (category === 'Cab') return 'Saathi Cabs (demo)'
  if (isTicket(category)) return route(category, details.from!, details.to!) ? operators[category] : undefined
  return providers[regionOf(area)][category][0]
}
function priceFor(category: DemoCategory, details: Details, text: string, area: Area): [[number, number], string | undefined] {
  if (category === 'Restaurant table') return [[details.party! * 350, details.party! * 600], details.party! > 8 ? `Group of ${details.party} needs manager approval` : undefined]
  if (category === 'Cab') return [cabFare(details.from!, details.to!), undefined]
  if (isTicket(category)) {
    const [low, high] = route(category, details.from!, details.to!), count = details.passengers!
    return [[low * count, high * count], high * count > 10_000 ? 'Ticket total exceeds ₹10,000' : undefined]
  }
  const expensive = /compressor|कंप्रेसर|கம்ப்ரசர்/.test(text)
  const [, low, high] = providers[regionOf(area)][category]
  return expensive ? [[4500, 6000], 'Estimate exceeds ₹3,000'] : [[low, high], undefined]
}

// Demo customer contact; the ledger stands in for the bookings database the backend will write to.
export const customerPhone = '+91 98•••• 4210'
export interface Notice { channel: 'WhatsApp'; to: string; text: string; at: number }
export interface Booking {
  id: string; service: Category; provider: string; area: Area; slot: string; price: [number, number]; language: Language; details?: string
  status: 'Booked' | 'Rescheduled' | 'Cancelled'; version: number; created: number; updated: number; notices: Notice[]
}
const notice = (text: string, at: number): Notice => ({ channel: 'WhatsApp', to: customerPhone, text, at })
export function syncBookings(bookings: Booking[], session: Session, now = Date.now()): Booking[] {
  const existing = bookings.find(item => item.id === session.id)
  if (session.phase === 'confirmed' && session.category && session.provider && session.price) {
    const fields = { service: session.category, provider: session.provider, area: session.area, slot: session.slot, price: session.price, language: session.language, details: describe(session.category, session.details) || undefined }
    const estimate = `${priceLabel(session.category)} ${fields.price.map(money).join('–')}`
    const what = [fields.provider, fields.details, fields.slot, showsArea(session.category) ? fields.area : ''].filter(Boolean).join(', ')
    if (!existing) return [...bookings, { id: session.id, ...fields, status: 'Booked', version: 1, created: now, updated: now, notices: [notice(`GharSaathi: Booking ${session.id} confirmed. ${what}. ${estimate}. Reply CANCEL to cancel.`, now)] }]
    if (existing.slot === fields.slot && existing.provider === fields.provider && existing.price.join() === fields.price.join()) return bookings
    return bookings.map(item => item !== existing ? item : { ...item, ...fields, status: 'Rescheduled', version: item.version + 1, updated: now, notices: [...item.notices, notice(`GharSaathi: Booking ${session.id} rescheduled to ${fields.slot} with ${fields.provider}. ${estimate}.`, now)] })
  }
  if (session.phase === 'cancelled' && existing && existing.status !== 'Cancelled') {
    return bookings.map(item => item !== existing ? item : { ...item, status: 'Cancelled', version: item.version + 1, updated: now, notices: [...item.notices, notice(`GharSaathi: Booking ${session.id} has been cancelled. ${nothingBooked(session.category)}`, now)] })
  }
  return bookings
}
export function reschedule(session: Session, slot: string, now = Date.now()) {
  if (!['review', 'confirmed', 'verify'].includes(session.phase) || !slotsFor(session.category).includes(slot)) return session
  return redraft(session, slot, now)
}
function redraft(session: Session, slot: string, now: number) {
  const updated = { ...session, slot, verify: undefined, ended: undefined, phase: 'review' as const }
  return record(updated, {}, 'update_draft', `Slot changed to ${slot}`, 53, now, readback(updated))
}
