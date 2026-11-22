import { useEffect, useRef, useState, type ReactNode } from 'react'
import { motion, useInView } from 'motion/react'
import { ArrowRight, AudioLines, BadgeCheck, Car, ClipboardList, Database, Headset, Home, LockKeyhole, MessageCircle, Mic, PhoneCall, ShieldAlert, Smartphone, Tv, UserRound, Volume2 } from 'lucide-react'
import { CountUp, Reveal, scrollToTarget } from './fx'
import { languages } from './demo'
import { defaults, economics, inr } from './impact'

const ease = [0.16, 1, 0.3, 1] as const
const chapters = [
  { id: 'brief-user', label: 'Target user & setting' },
  { id: 'brief-friction', label: 'Operational friction' },
  { id: 'brief-path', label: 'Action execution path' },
  { id: 'brief-roi', label: 'Commercial viability' },
]

function Chapter({ index, title, onActive, visual, children }: { index: number; title: ReactNode; onActive: (index: number) => void; visual: ReactNode; children: ReactNode }) {
  const ref = useRef<HTMLElement>(null)
  const inView = useInView(ref, { margin: '-45% 0px -45% 0px' })
  useEffect(() => { if (inView) onActive(index) }, [inView, index, onActive])
  return <article ref={ref} id={chapters[index].id} className="brief-chapter" aria-labelledby={`${chapters[index].id}-title`}>
    <Reveal className="brief-text">
      <span className="brief-num">0{index + 1} · {chapters[index].label}</span>
      <h3 id={`${chapters[index].id}-title`}>{title}</h3>
      {children}
    </Reveal>
    <Reveal delay={0.1} className="brief-visual"><div className="brief-card" aria-hidden="true">{visual}</div></Reveal>
  </article>
}

function Setting() {
  const noises: [typeof Tv, string][] = [[Tv, 'TV in the room'], [Car, 'Street traffic'], [Volume2, 'Pressure cooker']]
  return <div className="viz-setting">
    <div className="setting-phone"><span className="setting-ring" /><span className="setting-ring r2" /><Smartphone size={34} /></div>
    {noises.map(([Icon, label], index) => <span key={label} className={'noise-chip n' + index}><Icon size={13} />{label}</span>)}
    <div className="setting-people">
      <span><UserRound size={14} />Customer · phone at home</span>
      <span><Headset size={14} />Coordinator · desk dashboard</span>
    </div>
  </div>
}

function Friction() {
  const rows: [typeof PhoneCall, string, string][] = [
    [PhoneCall, 'Agent takes the call and writes notes', 'Mixed-language notes mistyped'],
    [ClipboardList, 'Re-types the issue into a booking form', 'Time change mid-call missed'],
    [Headset, 'Phones around for a free technician', 'Same job booked twice'],
    [MessageCircle, 'Calls back with the price, updates the ledger', 'Customer not told about changes'],
  ]
  const fixes = ['Spoken correction applied', 'Time re-checked on a noisy line', 'Duplicate check keeps the first booking', 'WhatsApp on every change']
  return <div className="viz-friction">
    <div className="friction-head"><span>Today, by hand</span><span>Saathi catches it</span></div>
    {rows.map(([Icon, step, risk], index) => <motion.div key={step} className="friction-row" initial={{ opacity: 0, x: -14 }} whileInView={{ opacity: 1, x: 0 }} viewport={{ once: true, amount: 0.6 }} transition={{ delay: index * 0.12, duration: 0.5, ease }}>
      <div className="friction-step"><Icon size={14} /><span>{step}</span><em>{risk}</em></div>
      <ArrowRight size={14} className="friction-arrow" />
      <span className="friction-fix"><BadgeCheck size={13} />{fixes[index]}</span>
    </motion.div>)}
  </div>
}

function Path() {
  const nodes: [string, string, string?][] = [
    ['voice', 'Customer speaks', 'Gemini Live, native audio'],
    ['tool', 'classify_issue', 'Emergency → escalate_to_human'],
    ['tool', 'check_duplicate', 'Same job → keep existing booking'],
    ['tool', 'find_providers'],
    ['tool', 'get_quote', 'Over the limit → coordinator review_quote'],
    ['tool', 'propose_booking', 'Noisy line → confirm_field first'],
    ['voice', 'Spoken read-back · “haan”', 'Unclear yes never books'],
    ['write', 'confirm_booking → bookings ledger', 'Versioned record, undo and reschedule'],
    ['write', 'notify_customer', 'WhatsApp + spoken confirmation'],
  ]
  return <ol className="viz-path">
    <span className="path-rail"><i /></span>
    {nodes.map(([kind, label, branch], index) => <motion.li key={label} className={'path-node ' + kind} initial={{ opacity: 0, y: 10 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, amount: 0.8 }} transition={{ delay: index * 0.07, duration: 0.45, ease }} style={{ animationDelay: `${index * 0.42}s` }}>
      <span className="path-dot">{kind === 'voice' ? <Mic size={11} /> : kind === 'write' ? <Database size={11} /> : <span />}</span>
      <b className={kind === 'tool' ? 'mono' : ''}>{label}</b>{branch && <small>{branch}</small>}
    </motion.li>)}
  </ol>
}

function Viability() {
  const result = economics(defaults)
  const share = Math.round(result.savingPerBooking / result.manualPerBooking * 100)
  return <div className="viz-roi">
    {([['Call centre', result.manualPerBooking, 'manual'], ['Saathi', result.agentPerBooking, 'agent']] as const).map(([label, value, kind]) => <div key={label} className={'roi-row ' + kind}>
      <span>{label}</span><span className="roi-track"><motion.i initial={{ width: 0 }} whileInView={{ width: `${value / result.manualPerBooking * 100}%` }} viewport={{ once: true, amount: 0.8 }} transition={{ duration: 1.2, ease }} /></span><b>{inr(value)}</b>
    </div>)}
    <span className="roi-caption">cost per booking · estimate</span>
    <div className="roi-figures">
      <div className="roi-hero"><strong>{inr(result.annualSaving)}</strong><span>estimated saving a year at {defaults.bookingsPerDay.toLocaleString('en-IN')} bookings/day</span></div>
      <div><strong><CountUp value={share} suffix="%" /></strong><span>lower cost per booking</span></div>
      <div><strong><CountUp value={Math.round(result.paybackDays)} suffix=" days" /></strong><span>to pay back a {inr(defaults.buildCost)} build</span></div>
    </div>
  </div>
}

export function Brief({ onOps }: { onOps: () => void }) {
  const [active, setActive] = useState(0)
  function jump(id: string) {
    const target = document.getElementById(id)
    if (target) scrollToTarget(target.getBoundingClientRect().top + window.scrollY - 110)
  }
  return <section id="brief" className="brief" aria-labelledby="brief-title">
    <Reveal className="section-head"><span className="kicker">The brief, answered</span><h2 id="brief-title">Four questions. <span className="grad">Four straight answers.</span></h2><p>Build with Gemini asks every team to define its user, the friction it removes, how a spoken request becomes a real action, and why it pays. Here is GharSaathi on each.</p></Reveal>
    <div className="brief-layout">
      <nav className="brief-index" aria-label="The brief">
        <ol>{chapters.map((chapter, index) => <li key={chapter.id}><a href={'#' + chapter.id} className={index === active ? 'active' : ''} aria-current={index === active ? 'true' : undefined} onClick={event => { event.preventDefault(); jump(chapter.id) }}><em>0{index + 1}</em>{chapter.label}</a></li>)}</ol>
        <span className="brief-meter" aria-hidden="true"><motion.i animate={{ scaleY: (active + 1) / chapters.length }} transition={{ duration: 0.6, ease }} /></span>
      </nav>
      <div className="brief-chapters">
        <Chapter index={0} onActive={setActive} visual={<Setting />} title={<>A household customer on a phone, <span className="grad">in a noisy home.</span></>}>
          <p>People calling for a plumber, electrician, AC technician or cleaner, or to book a restaurant table, a cab or a train, bus or flight ticket. They speak on a mobile at home or on the move, over a TV, traffic or a pressure cooker, in the language they think in.</p>
          <ul className="brief-facts">
            <li><Home size={15} /><span><b>Customer</b> Households in Indian cities. The demo covers Indiranagar, Koramangala and HSR Layout in Bengaluru, and Connaught Place, Gurugram and Noida in Delhi NCR.</span></li>
            <li><Headset size={15} /><span><b>Coordinator</b> A service-desk person who approves high-value jobs, large groups and expensive tickets, and takes emergencies.</span></li>
            <li><AudioLines size={15} /><span><b>Languages</b> {languages.join(', ')}, including mid-sentence switching.</span></li>
          </ul>
        </Chapter>
        <Chapter index={1} onActive={setActive} visual={<Friction />} title={<>Booking a repair is still <span className="grad">a call and a form.</span></>}>
          <p>Someone listens, re-types the issue, phones around for a free technician, calls back with a price and updates a ledger. Every handoff is a chance to get the time, the job or the customer wrong, and it gets harder with every extra language.</p>
          <p>Saathi does the whole booking in one conversation, and a person steps in only for approvals and emergencies.</p>
        </Chapter>
        <Chapter index={2} onActive={setActive} visual={<Path />} title={<>From a spoken sentence <span className="grad">to a ledger write.</span></>}>
          <p>Each step is a tool call with a logged result and timing. The agent picks the next step from what it heard, and the booking is committed only after a spoken read-back and a clear yes.</p>
          <ul className="brief-facts">
            <li><LockKeyhole size={15} /><span><b>Safe to act</b> Nothing is booked without a clear yes. Undo and reschedule update the same versioned record.</span></li>
            <li><ShieldAlert size={15} /><span><b>Exceptions</b> Emergencies, jobs over ₹3,000, groups over 8, tickets over ₹10,000, duplicates and noisy lines each take their own path.</span></li>
            <li><MessageCircle size={15} /><span><b>Confirmed back</b> Spoken confirmation plus a WhatsApp message on every change.</span></li>
          </ul>
        </Chapter>
        <Chapter index={3} onActive={setActive} visual={<Viability />} title={<>Cheaper per booking, <span className="grad">and it scales.</span></>}>
          <p>The Operations dashboard measures what the demo actually did: bookings completed, share fully automated, human touches, languages and issues caught. Next to that, an editable model turns those rates into cost per booking, annual saving and payback.</p>
          <p className="brief-note">The figures shown here are estimates from editable planning assumptions, with the AI cost based on Gemini Live list prices. They are not results from real customers.</p>
          <button className="ghost light" onClick={onOps}>Open the live calculator<ArrowRight size={15} /></button>
        </Chapter>
      </div>
    </div>
  </section>
}
