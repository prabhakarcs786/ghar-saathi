import { useState, type ReactNode } from 'react'
import { motion } from 'motion/react'
import { Clock3, Globe2, Headset, ShieldCheck, SlidersHorizontal, TrendingUp, Zap } from 'lucide-react'
import { languages, turnLatency, type Booking, type Session } from './demo'
import { defaults, economics, inr, measure, type Assumptions } from './impact'

const fields: [keyof Assumptions, string, number, number][] = [
  ['callMinutes', 'Call-centre minutes per booking', 0.5, 0.5],
  ['agentHourly', 'Agent cost per hour (₹, fully loaded)', 10, 10],
  ['aiPerMinute', 'Gemini Live cost per voice minute (₹)', 0.1, 0.1],
  ['voiceMinutes', 'Voice minutes per booking', 0.5, 0.5],
  ['reviewMinutes', 'Coordinator minutes per assisted booking', 0.5, 0.5],
  ['buildCost', 'One-time build and integration cost (₹)', 100_000, 100_000],
]

function Stat({ icon, label, value, note }: { icon: ReactNode; label: string; value: string; note?: string }) {
  return <div className="impact-stat"><span className="impact-label">{icon}{label}</span><strong>{value}</strong>{note && <small>{note}</small>}</div>
}

export function Impact({ sessions, bookings }: { sessions: Session[]; bookings: Booking[] }) {
  const [plan, setPlan] = useState<Assumptions>(defaults)
  const measured = measure(sessions, bookings, turnLatency)
  const result = economics(plan)
  const caught = measured.caught
  const caughtTotal = caught.corrections + caught.duplicates + caught.rechecks + caught.emergencies
  const scale = Math.max(result.manualPerBooking, result.agentPerBooking, 1)
  const set = (key: keyof Assumptions, value: number) => { if (Number.isFinite(value) && value >= 0) setPlan(previous => ({ ...previous, [key]: value })) }
  return <section className="panel impact" aria-labelledby="impact-title">
    <div className="panel-title"><TrendingUp size={19}/><h2 id="impact-title">Impact and unit economics</h2><span className="pill">Measured + estimated</span></div>
    <div className="impact-body">
      <div className="impact-measured">
        <h3>Measured in this demo</h3>
        <div className="impact-stats">
          <Stat icon={<ShieldCheck size={14}/>} label="Bookings completed" value={String(measured.booked)} />
          <Stat icon={<Zap size={14}/>} label="Fully automated" value={`${Math.round(measured.automation * 100)}%`} note="of confirmed bookings" />
          <Stat icon={<Headset size={14}/>} label="Human touches" value={String(measured.humanTouches)} note="approvals and handoffs" />
          <Stat icon={<Globe2 size={14}/>} label="Languages used" value={`${measured.languages} of ${languages.length}`} />
          <Stat icon={<Clock3 size={14}/>} label="Avg. first reply" value={measured.avgReply ? `${measured.avgReply} ms` : '—'} note={sessions.some(item => item.source === 'gemini') ? 'includes Gemini Live calls' : 'demo pipeline, not Gemini'} />
          <Stat icon={<ShieldCheck size={14}/>} label="Issues caught" value={String(caughtTotal)} note={`${caught.corrections} corrections · ${caught.duplicates} duplicates · ${caught.rechecks} noisy re-checks · ${caught.emergencies} emergencies`} />
        </div>
      </div>
      <div className="impact-scale">
        <h3>At scale <span>estimate</span></h3>
        <div className="impact-compare" aria-label="Cost per booking">
          {([['Call centre', result.manualPerBooking, 'manual'], ['Saathi', result.agentPerBooking, 'agent']] as const).map(([label, value, kind]) => <div className={'compare-row ' + kind} key={label}><span>{label}</span><span className="compare-track"><motion.i initial={false} animate={{ width: `${Math.max(2, value / scale * 100)}%` }} transition={{ duration: 0.6, ease: [0.16, 1, 0.3, 1] }} /></span><b>{inr(value)}</b></div>)}
          <small>cost per booking</small>
        </div>
        <div className="impact-outputs">
          <Stat icon={<TrendingUp size={14}/>} label="Saving per booking" value={inr(result.savingPerBooking)} />
          <Stat icon={<TrendingUp size={14}/>} label="Annual saving" value={inr(result.annualSaving)} note={`at ${plan.bookingsPerDay.toLocaleString('en-IN')} bookings/day`} />
          <Stat icon={<Clock3 size={14}/>} label="Agent hours freed" value={`${Math.round(result.hoursFreedPerDay).toLocaleString('en-IN')}/day`} />
          <Stat icon={<Zap size={14}/>} label="Payback" value={Number.isFinite(result.paybackDays) ? `${Math.max(1, Math.round(result.paybackDays))} days` : 'Not reached'} />
        </div>
        <label className="impact-range"><span>Bookings per day <b>{plan.bookingsPerDay.toLocaleString('en-IN')}</b></span><input type="range" min={100} max={50_000} step={100} value={plan.bookingsPerDay} onChange={event => set('bookingsPerDay', Number(event.target.value))} /></label>
        <label className="impact-range"><span>Fully automated <b>{Math.round(plan.automation * 100)}%</b></span><input type="range" min={0} max={100} step={1} value={Math.round(plan.automation * 100)} onChange={event => set('automation', Number(event.target.value) / 100)} /></label>
        <details className="impact-assumptions">
          <summary><SlidersHorizontal size={14}/>Assumptions</summary>
          <button className="text-action" disabled={!measured.booked} onClick={() => set('automation', measured.automation)}>Use measured automation ({Math.round(measured.automation * 100)}%)</button>
          <div className="assumption-grid">{fields.map(([key, label, step, min]) => <label className="form-field" key={key}>{label}<input type="number" min={min} step={step} value={plan[key]} onChange={event => set(key, Number(event.target.value))} /></label>)}</div>
          <button className="text-action" onClick={() => setPlan(defaults)}>Reset assumptions</button>
        </details>
        <p className="impact-note">Estimates from the assumptions above, not measured results. The AI rate uses Gemini 3.8 Live list prices (Nov 2026: $0.005/min audio in, $0.018/min out) at about ₹88 per US dollar; check current pricing before publishing.</p>
      </div>
    </div>
  </section>
}
