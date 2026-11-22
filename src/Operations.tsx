import { useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { Activity, ArrowUpRight, BadgeCheck, Check, CheckCheck, ChevronDown, CircleDollarSign, Clock3, Database, Gauge, Headset, ListChecks, MessageCircle, Pencil, Radio, ShieldAlert, Timer, X } from 'lucide-react'
import { money, phaseLabel, progressing, quote, type Booking, type Session } from './demo'
import { stamp } from './Studio'
import { spot, Ticker } from './fx'
import { Orb } from './Orb'
import { Waveform } from './Waveform'
import { Impact } from './ImpactPanel'

function Sparkline({ values }: { values: number[] }) {
  if (values.length < 2 || Math.max(...values) === Math.min(...values)) return null
  const low = Math.min(...values) - 20, high = Math.max(...values) + 20
  const points = values.map((value, index) => `${(index / (values.length - 1)) * 100},${30 - ((value - low) / (high - low)) * 26}`).join(' ')
  return <svg className="sparkline" viewBox="0 0 100 32" preserveAspectRatio="none" aria-hidden="true"><polyline points={`0,32 ${points} 100,32`} className="spark-fill" /><polyline points={points} className="spark-line" /></svg>
}

interface Props { sessions: Session[]; bookings: Booking[]; paused: boolean; backend?: boolean; onOpen: (id: string) => void; onDecide: (id: string, yes: boolean) => void; onPrice: (id: string) => void }
// A backend call that stopped mid-way (for example, the caller hung up) is not live after this long.
const STALE_MS = 120_000
const lastSeen = (item: Session) => Math.max(item.start, ...item.trace.map(step => step.at), ...item.captions.map(line => line.at))
export function Operations({ sessions, bookings, paused, backend, onOpen, onDecide, onPrice }: Props) {
  const [filter, setFilter] = useState('all')
  const [expanded, setExpanded] = useState(false)
  const completed = sessions.filter(item => item.phase === 'confirmed')
  const pending = sessions.filter(item => item.phase === 'approval')
  const emergency = sessions.filter(item => item.emergency && item.phase === 'escalated')
  const latency = sessions.flatMap(item => item.latency ? [item.latency] : [])
  const mean = (values: number[]) => values.length ? Math.round(values.reduce((sum, value) => sum + value, 0) / values.length) : 0
  const trace = sessions.flatMap(item => item.trace.map(event => ({ ...event, id: item.id }))).filter(item => filter === 'all' || item.id === filter).sort((left, right) => right.at - left.at)
  const live = sessions.filter(item => progressing(item.phase) && (item.source !== 'gemini' || Date.now() - lastSeen(item) < STALE_MS))
  const waiting = pending.length + emergency.length
  const actions = sessions.reduce((sum, item) => sum + item.trace.length, 0)
  const metrics = [
    { icon: BadgeCheck, label: 'Bookings completed', value: completed.length, pad: 2, note: `${completed.length ? Math.round(completed.filter(item => !item.assisted).length / completed.length * 100) : 0}% fully automated`, theme: 'water' },
    { icon: Gauge, label: 'Response latency', value: latency.at(-1) || 0, unit: 'ms', note: `${mean(latency)} ms rolling mean`, theme: 'cool', spark: true },
    { icon: Timer, label: 'Avg. booking time', value: mean(completed.map(item => ((item.ended || item.start) - item.start) / 1000)), unit: 's', note: 'First request to confirmation', theme: 'clean' },
    { icon: Headset, label: 'Coordinator queue', value: pending.length + emergency.length, pad: 2, note: `${emergency.length} emergency handoffs`, theme: 'electric' },
  ]
  return <div className="ops">
    <section className={'ops-signal panel' + (live.length ? ' live' : '')} aria-label="Agent activity">
      <div className="signal-orb" aria-hidden="true"><Orb energy={live.length ? 1 : waiting ? 0.45 : 0.1} paused={paused} /></div>
      <div className="signal-copy"><span className="signal-kicker"><i />Agent activity</span><strong>{live.length ? `Handling ${live.length} live session${live.length > 1 ? 's' : ''}` : waiting ? `${waiting} waiting on a coordinator` : 'Listening for new requests'}</strong><span>{sessions.length} sessions · {actions} agent actions logged</span></div>
      <div className="signal-wave" aria-hidden="true"><Waveform active={live.length > 0} paused={paused} /></div>
    </section>
    <div className="metric-grid">{metrics.map((metric, index) => <motion.section key={metric.label} className={'metric panel ' + metric.theme} onPointerMove={spot} initial={{ opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: index * 0.06, duration: 0.5, ease: [0.16, 1, 0.3, 1] }}><div className="metric-label"><metric.icon size={17}/>{metric.label}</div><strong><Ticker value={metric.value} pad={metric.pad}/><small>{metric.unit}</small></strong><span>{metric.note}</span>{metric.spark && <Sparkline values={latency.slice(-12)}/>}</motion.section>)}</div>
    <div className="ops-grid"><section className="panel trace-panel"><div className="panel-title"><Activity size={19}/><h2>Action timeline</h2><label className="compact-select"><span className="sr-only">Filter timeline by session</span><select value={filter} onChange={event => setFilter(event.target.value)}><option value="all">All sessions</option>{sessions.map(item => <option key={item.id}>{item.id}</option>)}</select><ChevronDown size={13}/></label></div>
      <div className="trace-list" aria-live="polite"><AnimatePresence initial={false}>{trace.slice(0, expanded ? undefined : 6).map(item => <motion.div layout className="trace-row" key={`${item.id}-${item.at}-${item.tool}`} initial={{ opacity: 0, x: -18, backgroundColor: 'rgba(16,185,129,0.12)' }} animate={{ opacity: 1, x: 0, backgroundColor: 'rgba(16,185,129,0)' }} exit={{ opacity: 0 }} transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1], backgroundColor: { duration: 1.6 } }}><span className={'trace-icon ' + item.status}>{item.status === 'done' ? <Check size={13}/> : <Clock3 size={13}/>}</span><div><strong>{item.tool}</strong><p>{item.detail}</p><small>{item.id} · {stamp(item.at)}</small></div><span className="trace-duration">{item.ms ? `${item.ms} ms` : 'manual'}</span></motion.div>)}</AnimatePresence>{trace.length === 0 && <p className="empty">Waiting for the first agent action.</p>}</div>
      {trace.length > 6 && <button className="list-more" onClick={() => setExpanded(value => !value)}>{expanded ? 'Show recent actions' : `Show all ${trace.length} actions`}<ChevronDown size={14}/></button>}
    </section><section className="panel queue"><div className="panel-title"><ListChecks size={19}/><h2>Approval queue</h2><span className="pill warm">{pending.length + emergency.length} open</span></div>
      {pending.map(item => <div className="queue-item" key={item.id}><span className="small-code">{item.id} / ESTIMATE</span><h3>{item.category}</h3><p>{item.reason}</p><div className="queue-quote"><CircleDollarSign size={15}/>{quote(item)}<button className="icon-button" title="Edit estimate" aria-label={`Edit estimate for ${item.id}`} onClick={() => onPrice(item.id)}><Pencil size={14}/></button></div><div className="queue-actions"><button className="button primary" onClick={() => onDecide(item.id, true)}><Check size={15}/>Approve</button><button className="button secondary" onClick={() => onDecide(item.id, false)}><X size={15}/>Reject</button></div></div>)}
      {emergency.map(item => <div className="queue-item" key={item.id}><span className="small-code danger">{item.id} / EMERGENCY</span><h3><ShieldAlert size={17}/>Safety handoff</h3><p>{item.reason}</p><button className="text-action" onClick={() => onOpen(item.id)}>View session <ArrowUpRight size={14}/></button></div>)}
      {!pending.length && !emergency.length && <div className="empty"><Check size={20}/><p>No requests awaiting review.</p></div>}
    </section></div>
    <Impact sessions={sessions} bookings={bookings} />
    <div className="ledger-grid">
      <section className="panel ledger" aria-labelledby="ledger-title"><div className="panel-title"><Database size={19}/><h2 id="ledger-title">Bookings ledger</h2><span className="pill">{backend ? 'Backend SQLite + demo' : 'Mock database'} · {bookings.length}</span></div>
        {bookings.length ? <div className="table-scroll"><table><thead><tr><th>Booking</th><th>Service</th><th>Details</th><th>Provider</th><th>Slot</th><th>Price</th><th>Status</th><th>Ver.</th><th>Updated</th></tr></thead><tbody>{bookings.slice().reverse().map(item => <tr key={item.id}><td>{item.id}</td><td>{item.service}</td><td>{item.details || '—'}</td><td>{item.provider}</td><td>{item.slot}</td><td>{item.price.map(money).join(' – ')}</td><td><span className={'pill ' + (item.status === 'Cancelled' ? '' : item.status === 'Rescheduled' ? 'warm' : 'green')}>{item.status}</span></td><td>v{item.version}</td><td>{stamp(item.updated)}</td></tr>)}</tbody></table></div>
          : <div className="empty"><Database size={20}/><p>Confirmed bookings are written here.</p></div>}
      </section>
      <section className="panel outbox" aria-labelledby="outbox-title"><div className="panel-title"><MessageCircle size={19}/><h2 id="outbox-title">Customer notifications</h2><span className="pill">Simulated</span></div>
        <div className="outbox-list">{bookings.flatMap(item => item.notices.map((note, index) => ({ ...note, key: `${item.id}-${index}` }))).sort((left, right) => right.at - left.at).slice(0, 5).map(note => <div className="notice" key={note.key}><span className="notice-meta"><MessageCircle size={12}/>{note.channel} · {note.to} · {stamp(note.at)}</span><p>{note.text}</p><span className="notice-status"><CheckCheck size={13}/>Delivered (simulated)</span></div>)}
          {!bookings.length && <div className="empty"><MessageCircle size={20}/><p>Confirmations sent to customers appear here.</p></div>}</div>
      </section>
    </div>
    <section className="panel sessions"><div className="panel-title"><Radio size={19}/><h2>Sessions</h2><span className="pill">{sessions.length}</span></div><div className="table-scroll"><table><thead><tr><th>Session</th><th>Service</th><th>Language</th><th>Status</th><th><span className="sr-only">Open session</span></th></tr></thead><tbody>{sessions.slice().reverse().map(item => <tr key={item.id}><td>{item.id}</td><td>{item.category || 'Unclassified'}</td><td>{item.language}</td><td><span className={'pill ' + (item.phase === 'confirmed' ? 'green' : item.assisted ? 'warm' : '')}>{phaseLabel[item.phase]}</span></td><td><button className="icon-button" aria-label={`Open ${item.id} in Voice Studio`} title="Open in Voice Studio" onClick={() => onOpen(item.id)}><ArrowUpRight size={16}/></button></td></tr>)}</tbody></table></div></section>
  </div>
}