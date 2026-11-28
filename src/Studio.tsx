import { useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { ArrowDownToLine, ArrowUpRight, AudioLines, BusFront, CalendarClock, CarTaxiFront, Check, ChevronDown, CircleDollarSign, ClipboardList, Clock3, Copy, FileText, Globe2, Keyboard, LockKeyhole, MapPin, MessageSquareText, Mic, Plane, Plus, Radio, Route, Send, ShieldCheck, Snowflake, Sparkles, Square, TrainFront, UserRound, Users, UtensilsCrossed, Volume2, VolumeX, Waves, Wrench, Zap } from 'lucide-react'
import { Waveform } from './Waveform'
import { Orb } from './Orb'
import { SaathiBrowser } from './SaathiBrowser'
import type { AgentSite, AskKind, PartnerKind, WebView } from './agent'
import type { VoiceMode } from './main'
import { describe, phaseLabel, presets, priceLabel, progressing, quote, regionOf, sampleFor, showsArea, turnLatency, verticalOf, type Area, type Caption, type Category, type Language, type Phase, type Session, type Vertical } from './demo'

export interface VoiceUI { mode: VoiceMode; supported: boolean; listening: boolean; starting: boolean; speaking: boolean; interim: string; noise: number; noisy: boolean; setNoisy: (noisy: boolean) => void; setMode: (mode: VoiceMode) => void; onTalk: () => void }
const modeLabel: Record<VoiceMode, string> = { sim: 'Simulated', live: 'Browser mic', gemini: 'Gemini Live' }
const lineQuality = (voice: VoiceUI) => voice.mode === 'sim' ? (voice.noisy ? 'Noisy line · simulated' : undefined) : !voice.listening ? undefined : voice.noise > 0.2 ? 'Noisy line' : voice.noise > 0.08 ? 'Some background noise' : 'Clear line'
function TurnTags({ captions, index }: { captions: Caption[]; index: number }) {
  const item = captions[index], ms = turnLatency(captions, index)
  if (!item) return null
  const tags = [
    item.who === 'You' && item.lang && <span className="turn-tag lang" key="lang">{item.lang} · {Math.round((item.confidence ?? 0) * 100)}%</span>,
    item.clarity !== undefined && item.clarity < 0.85 && <span className={'turn-tag ' + (item.clarity < 0.6 ? 'cut' : 'time')} key="heard" title="Speech recognition confidence">Heard {Math.round(item.clarity * 100)}%</span>,
    item.correction && <span className="turn-tag fix" key="fix">Corrected {item.correction.from} → {item.correction.to}</span>,
    ms !== undefined && ms > 0 && <span className="turn-tag time" key="time"><Zap size={10} />{ms} ms</span>,
    item.interrupted && <span className="turn-tag cut" key="cut">Interrupted</span>,
  ].filter(Boolean)
  return tags.length ? <span className="turn-tags">{tags}</span> : null
}

const milestones = ['Heard', 'Matched', 'Quoted', 'Read back', 'Booked']
const milestone: Partial<Record<Phase, number>> = { listening: 0, clarify: 0, escalated: 0, duplicate: 0, matching: 1, unavailable: 1, pricing: 2, approval: 2, rejected: 2, drafting: 3, verify: 3, review: 3, confirmed: 4 }
function tilt(event: ReactPointerEvent<HTMLElement>) {
  const box = event.currentTarget.getBoundingClientRect()
  const x = (event.clientX - box.left) / box.width, y = (event.clientY - box.top) / box.height
  event.currentTarget.style.setProperty('--ry', `${(x - 0.5) * 10}deg`)
  event.currentTarget.style.setProperty('--rx', `${(0.5 - y) * 10}deg`)
  event.currentTarget.style.setProperty('--mx', `${x * 100}%`)
  event.currentTarget.style.setProperty('--my', `${y * 100}%`)
}
function untilt(event: ReactPointerEvent<HTMLElement>) { event.currentTarget.style.setProperty('--rx', '0deg'); event.currentTarget.style.setProperty('--ry', '0deg') }

export const icons: Record<Category, typeof Wrench> = { 'Home service': Wrench, Plumbing: Wrench, Electrical: Zap, 'AC service': Snowflake, Cleaning: Sparkles, 'Restaurant table': UtensilsCrossed, Cab: CarTaxiFront, Train: TrainFront, Bus: BusFront, Flight: Plane }
const classes: Record<Category, string> = { 'Home service': 'water', Plumbing: 'water', Electrical: 'electric', 'AC service': 'cool', Cleaning: 'clean', 'Restaurant table': 'dine', Cab: 'travel', Train: 'travel', Bus: 'travel', Flight: 'travel' }
export const categoryClass = (category: Category) => classes[category]
const verticalName: Record<Vertical, string> = { home: 'Home', dining: 'Dining', travel: 'Travel' }
// How each vertical names the booking card fields.
const fieldNames: Record<Vertical, { provider: string; detail: string }> = { home: { provider: 'Provider', detail: '' }, dining: { provider: 'Restaurant', detail: 'Party' }, travel: { provider: 'Operator', detail: 'Route' } }
const timeName = (category?: Category) => category === 'Restaurant table' ? 'Table time' : category === 'Cab' ? 'Pickup' : verticalOf(category) === 'travel' ? 'Departure' : 'Time slot'
export const stamp = (value: number) => new Date(value).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' })

interface Props {
  session?: Session; language: Language; area: Area; sound: boolean; paused: boolean; voice: VoiceUI; toggleSound: () => void; onStart: (text: string) => void;
  onType: () => void; onCancel: () => void; onConfirm: () => void; onSlot: () => void; onNew: () => void; onOps: () => void; onReply: (text: string) => void;
  web: WebView; onWebStart: (task: string, site?: AgentSite) => void; onWebPick: (site: AgentSite) => void; onWebAnswer: (kind: AskKind, value: string) => void; onWebPause: () => void; onWebStop: () => void;
}
const heroText: Record<string, string> = {
  listening: 'Listening to your request.', matching: 'Finding a local pro.', pricing: 'Checking your estimate.', drafting: 'Preparing your booking.',
  review: 'Ready for your review.', approval: 'Checking with the team.', confirmed: 'Your visit is booked.', escalated: 'Connecting to a coordinator.',
  clarify: 'Tell me a little more.', unavailable: 'No provider available.', rejected: 'Estimate not approved.', cancelled: 'Session cancelled.',
  duplicate: 'Is this the same issue?', verify: 'Checking one detail.', merged: 'Existing booking kept.',
}
// Restaurant and travel bookings are not visits by a professional.
const bookingHero: Record<string, string> = { matching: 'Checking availability.', pricing: 'Checking the price.', confirmed: 'You’re booked.', unavailable: 'Not available.', rejected: 'Booking not approved.' }
const hero = (session: Session) => (verticalOf(session.category) !== 'home' && bookingHero[session.phase]) || heroText[session.phase]

export function Studio(props: Props) {
  const { session, language, area, sound, paused, voice } = props
  const live = voice.mode !== 'sim'
  const gemini = voice.mode === 'gemini'
  const [transcript, setTranscript] = useState(false)
  const [browserRequest, setBrowserRequest] = useState<{ kind: PartnerKind }>()
  const isBusy = !!session && progressing(session.phase) || voice.speaking
  const current = session?.phase
  const websiteBooking = session?.trace.some(step => step.status === 'done' && (step.tool === 'book_on_website' || step.tool === 'web_booking'))
  const focusBrowser = () => document.getElementById('sbrowser-title')?.closest('section')?.focus()
  const energy = isBusy ? 1 : current === 'review' || current === 'approval' || current === 'clarify' ? 0.45 : 0.08
  const recent = session ? session.trace.slice(-3).reverse() : []
  const waiting = !session || ['confirmed', 'cancelled', 'rejected', 'unavailable', 'escalated', 'merged'].includes(session.phase)
  const latest = session?.captions.at(-1)
  const caption = !session ? 'What can I book for you today?' : latest?.text
  const vertical = verticalOf(session?.category)
  const detail = session && describe(session.category, session.details)
  const fields = [
    [session?.category ? icons[session.category] : Wrench, 'Service', session?.category, 'Awaiting request'],
    ...(vertical === 'home' ? [] : [[vertical === 'dining' ? Users : Route, fieldNames[vertical].detail, detail, 'Not given']]),
    [UserRound, fieldNames[vertical].provider, session?.provider, 'Not assigned'],
    [CalendarClock, timeName(session?.category), session?.provider ? session.slot : undefined, 'Not selected'],
    [CircleDollarSign, priceLabel(session?.category), session?.price ? quote(session) : undefined, 'Pending quote'],
  ]
  const panelState = voice.speaking ? 'Speaking' : !session ? (gemini && voice.listening ? 'On call' : 'Standby') : phaseLabel[session.phase]
  const quality = lineQuality(voice)
  const noisyLine = quality?.startsWith('Noisy') ?? false
  const captions = session?.captions ?? []
  const lastReply = captions.map((_, index) => turnLatency(captions, index)).filter(ms => ms !== undefined && ms > 0).at(-1)
  const context = !session ? undefined
    : current === 'approval' || current === 'escalated' ? { icon: Radio, label: 'View handoff', run: props.onOps }
    : current === 'clarify' ? { icon: Keyboard, label: 'Add detail', run: props.onType }
    : waiting ? { icon: Plus, label: 'New session', run: props.onNew }
    : websiteBooking ? { icon: Globe2, label: 'View partner browser', run: focusBrowser }
    : { icon: Square, label: 'End session', run: props.onCancel }
  function download() {
    if (!session) return
    const body = session.captions.map(item => `${stamp(item.at)}  ${item.who}: ${item.text}`).join('\n')
    const url = URL.createObjectURL(new Blob([body], { type: 'text/plain;charset=utf-8' }))
    const link = document.createElement('a'); link.href = url; link.download = `${session.id}-transcript.txt`; link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  return <>
    {session?.emergency && <div className="emergency" role="alert"><ShieldCheck size={18} /><span><strong>Safety handoff.</strong> Move to safety and call local emergency services in immediate danger. This demo cannot dispatch help.</span></div>}
    {props.web.state !== 'running' && !props.web.choices && <section className="browser-shortcuts" aria-label="Book on a partner website">
      <span><Globe2 size={17} /> Book on a partner website</span>
      <button onClick={() => setBrowserRequest({ kind: 'home' })}><Wrench size={15} />Book a home service</button>
      <button onClick={() => setBrowserRequest({ kind: 'cab' })}><CarTaxiFront size={15} />Find a cab</button>
      <button onClick={() => setBrowserRequest({ kind: 'table' })}><UtensilsCrossed size={15} />Reserve a table</button>
    </section>}
    <div className="studio-grid">
      <section className={'console' + (isBusy ? ' live' : '') + (noisyLine ? ' noisy' : '')} aria-labelledby="agent-title" tabIndex={-1}>
        <div className="console-screen">
          <div className="scope-grid" aria-hidden="true" />
          <div className="console-heading"><div className="overline mint"><AudioLines size={16} strokeWidth={2} /> SAATHI VOICE AGENT</div><div className="heading-chips"><span className="mode-switch" role="group" aria-label="Voice input">{(['sim', 'live', 'gemini'] as const).map(mode => <button key={mode} aria-pressed={voice.mode === mode} onClick={() => voice.setMode(mode)}>{modeLabel[mode]}</button>)}</span>{lastReply !== undefined && <span className="reply-chip" title="Time from a request to Saathi's first reply, for the last measured turn"><Zap size={11} />{lastReply} ms</span>}{quality && <span className={'line-chip' + (noisyLine ? ' noisy' : '')}><Waves size={11} />{quality}</span>}{session && <span className="session-chip">{session.id}</span>}<span className="lang-chip"><Globe2 size={12} />{session?.language ?? language}</span><span className={'mode-light ' + (isBusy ? 'busy' : '')}><i />{panelState}</span></div></div>
          <div className="console-intro"><AnimatePresence mode="wait" initial={false}><motion.h2 id="agent-title" key={session?.phase ?? 'idle'} initial={{ opacity: 0, y: 12, filter: 'blur(6px)' }} animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }} exit={{ opacity: 0, y: -10, filter: 'blur(6px)' }} transition={{ duration: 0.35 }}>{session ? hero(session) : 'Hey, I’m Saathi.'}</motion.h2></AnimatePresence>{voice.listening ? <p className="live-caption interim" aria-live="polite">{voice.interim || (gemini ? (latest?.text ?? 'On call with Saathi… speak now') : 'Listening… speak now')}<i className="caret" aria-hidden="true" /></p> : <p key={caption} className={session ? 'live-caption' : ''}>{caption}</p>}{session && !voice.listening && <TurnTags captions={captions} index={captions.length - 1} />}</div>
          <div className="signal-stage"><div className="signal-axis" /><Waveform active={isBusy} paused={paused} />
            <div className="stage-orb" aria-hidden="true"><div className="stage-halo" /><Orb energy={energy} paused={paused} /></div>
            <div className="trace-chips" aria-hidden="true"><AnimatePresence initial={false}>{recent.map(item => <motion.div layout key={`${item.at}-${item.tool}`} className={'trace-chip ' + item.status} initial={{ opacity: 0, x: -24, scale: 0.92, filter: 'blur(6px)' }} animate={{ opacity: 1, x: 0, scale: 1, filter: 'blur(0px)' }} exit={{ opacity: 0, scale: 0.9 }} transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}><span className="chip-icon">{item.status === 'done' ? <Check size={11} strokeWidth={3} /> : <Clock3 size={11} />}</span><span className="chip-body"><b>{item.tool}</b><span>{item.detail}</span></span>{item.ms > 0 && <em>{item.ms} ms</em>}</motion.div>)}</AnimatePresence></div>
          </div>
          <div className="scope-scale" aria-hidden="true"><span>01</span><i /><span>02</span><i /><span>03</span><i /><span>04</span><i /><span>05</span></div>
        </div>
        <div className="console-controls">
          <span className="mic-wrap">
          {live ? <button className={'button mic' + (voice.listening ? ' hot' : '')} onClick={voice.onTalk} aria-pressed={voice.listening} disabled={!voice.supported || voice.starting}><Mic size={17} />{gemini ? (voice.listening ? 'End call' : voice.starting ? 'Connecting…' : 'Call Saathi') : voice.listening ? 'Stop listening' : voice.starting ? 'Starting mic…' : 'Tap to talk'}</button>
            : !session ? <button className="button mic" onClick={() => props.onWebStart('')} disabled={voice.starting}><Mic size={17} />Call Saathi</button>
            : context && <button className="button mic" onClick={context.run}><context.icon size={context.icon === Square ? 14 : 17} />{context.label}</button>}
          </span>
          <span className={'level' + (live && voice.listening ? ' mic' : isBusy ? ' on' : '')} aria-hidden="true">{Array.from({ length: 9 }, (_, index) => <i key={index} style={{ animationDelay: `${(index % 5) * -0.17}s`, '--k': [0.5, 0.8, 1, 0.7, 0.9, 0.6, 1, 0.75, 0.55][index] } as CSSProperties} />)}</span>
          {live && context && <button className="type-action" onClick={context.run}><context.icon size={16} /><span>{context.label}</span></button>}
          {!live && !session && <button className="type-action" onClick={() => props.onStart(sampleFor(language, 0, area))}>Start session</button>}
          {!live && <button className="type-action noise-toggle" onClick={() => voice.setNoisy(!voice.noisy)} aria-pressed={voice.noisy} title="Simulate a noisy phone line for new requests"><Waves size={17} /><span>Noisy line</span></button>}
          <button className="type-action" onClick={props.onType} title="Type a request"><Keyboard size={19} /><span>Type instead</span></button>
          {!gemini && <button className="audio-action" onClick={props.toggleSound} aria-pressed={sound} aria-label={sound ? 'Mute read-back' : 'Enable spoken read-back'} title={sound ? 'Mute read-back' : 'Enable spoken read-back'}>{sound ? <Volume2 size={18} /> : <VolumeX size={18} />}</button>}
        </div>
        {gemini && <p className="live-note gemini-note">{voice.supported ? 'Your voice streams to the GharSaathi backend and Gemini Live. Saathi replies by voice; every tool runs on the server, and a booking is confirmed only after your own clear yes, checked by the server. Buttons and typed text are sent as your words in the call.' : 'Gemini Live needs a browser with microphone access and audio worklets, such as current Chrome, Edge, Safari or Firefox.'}</p>}
        {voice.mode === 'live' && <p className="live-note">{voice.supported ? 'Browser mic uses this browser’s speech recognition, which may send audio to the browser provider, with the local simulation. Say “haan” to confirm, a new time to change it, or “cancel”.' : 'Browser mic needs a browser with speech recognition, such as Chrome, Edge or Safari. Simulated mode still works here.'}</p>}
      </section>
      <section className="booking panel" aria-labelledby="booking-title">
        <div className="booking-head"><div className="heading-icon"><ClipboardList size={19}/></div><h2 id="booking-title">Booking preview</h2><span className={'pill ' + (current === 'confirmed' ? 'green' : '')}>{current === 'confirmed' ? 'Booked' : current === 'cancelled' ? 'Closed' : 'Draft'}</span></div>
        <ol className="milestones" aria-label="Booking progress">
          <span className="milestone-track" aria-hidden="true"><motion.i initial={false} animate={{ scaleX: session && current !== 'cancelled' ? (milestone[session.phase] ?? 0) / (milestones.length - 1) : 0 }} transition={{ duration: 0.7, ease: [0.16, 1, 0.3, 1] }} /></span>
          {milestones.map((label, index) => { const reached = !!session && current !== 'cancelled' && (milestone[session.phase] ?? -1) >= index; return <li key={label} className={reached ? 'reached' : ''} aria-current={reached && milestone[session!.phase] === index ? 'step' : undefined}><span className="milestone-dot">{reached && <Check size={10} strokeWidth={3}/>}</span><span className="milestone-label">{label}</span></li> })}
        </ol>
        <dl className="booking-fields">
          {fields.map(tuple => {
            const [Icon, title, value, empty] = tuple as [typeof Wrench, string, string | undefined, string]
            return <div className={'booking-field' + (value ? ' filled' : '')} key={title}><dt><Icon size={16}/>{title}</dt><dd className={value ? 'field-value' : ''}><AnimatePresence mode="popLayout" initial={false}><motion.span key={value || empty} initial={{ opacity: 0, y: 10, filter: 'blur(4px)' }} animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.35 }}>{value || empty}</motion.span></AnimatePresence></dd></div>
          })}
        </dl>
        {session && showsArea(session.category) && <div className="booking-location"><MapPin size={13}/>{session.area}, {regionOf(session.area)}</div>}
        <div className="booking-foot">
          {current === 'review' && websiteBooking ? <button className="text-action" onClick={focusBrowser}><Globe2 size={15}/>Review, approve or stop in Saathi’s browser</button>
            : current === 'review' ? <><button className="button primary" onClick={props.onConfirm}><Check size={16}/>Confirm booking</button><button className="text-action" onClick={props.onSlot}>Change slot</button></>
            : current === 'confirmed' ? <><div className="confirmed-line"><ShieldCheck size={17}/>{session?.id} confirmed</div><p className="foot-note saved"><Send size={13} />Saved to bookings ledger</p>{websiteBooking ? <p className="foot-note">Manage this booking on the partner website.</p> : <div className="inline-links"><button onClick={props.onSlot}>Reschedule</button><button onClick={props.onCancel}>Cancel booking</button></div>}</>
            : current === 'duplicate' ? <><p className="foot-note"><Copy size={14} />Possible duplicate of {session?.duplicateOf}</p><div className="answer-row"><button className="button primary" onClick={() => props.onReply('Yes, same issue')}>Same issue</button><button className="button secondary" onClick={() => props.onReply('No, a different issue')}>New issue</button></div></>
            : current === 'verify' ? <><p className="foot-note"><Waves size={14} />Time unclear on a noisy line</p><div className="answer-row"><button className="button primary" onClick={() => props.onReply('Yes')}><Check size={16}/>Yes, that’s right</button><button className="button secondary" onClick={props.onSlot}>Change time</button></div></>
            : <div className="confirmation-lock"><LockKeyhole size={14} />{current === 'approval' ? 'Coordinator approval required' : current === 'merged' ? `Existing booking ${session?.duplicateOf} kept` : current === 'cancelled' || current === 'rejected' ? 'No booking scheduled' : 'Confirmation required'}</div>}
        </div>
      </section>
    </div>
    <SaathiBrowser view={props.web} area={area} language={language} request={browserRequest} starting={voice.starting} inCall={gemini && voice.listening} onStart={props.onWebStart} onPick={props.onWebPick} onAnswer={props.onWebAnswer} onPause={props.onWebPause} onStop={props.onWebStop} />
    <section className="quick" aria-labelledby="quick-title"><div className="section-title"><span className="section-glyph"><Zap size={17}/></span><h2 id="quick-title">{gemini ? 'Quick requests for Saathi' : 'Try a simulated booking'}</h2><div className="section-line"/></div>
      <div className="request-grid">{presets.map((category, index) => { const Icon = icons[category]; return <button key={category} className={'request ' + categoryClass(category)} onPointerMove={tilt} onPointerLeave={untilt} onClick={() => props.onStart(sampleFor(language, index, area))}><span className="request-top"><span className="service-icon"><Icon size={21} strokeWidth={1.7}/></span><span className="request-kind" aria-hidden="true">{verticalName[verticalOf(category)]}</span><span className="request-lang" aria-hidden="true">{language}</span><ArrowUpRight size={16} className="request-arrow"/></span><strong>{category}</strong><span className="sample-quote">“{sampleFor(language, index, area)}”</span></button> })}</div>
    </section>
    <section className="transcript panel"><button className="transcript-toggle" onClick={() => setTranscript(value => !value)} aria-expanded={transcript} aria-controls="captions"><MessageSquareText size={18}/><strong>Session transcript</strong><span className="message-count">{session?.captions.length || 0} messages</span><ChevronDown size={16} className={transcript ? 'rotated' : ''}/></button>
      {transcript && <div id="captions" className="captions">{session ? <>{session.captions.map((item, index) => <div className="caption-row" key={index}><span className={'speaker ' + (item.who === 'You' ? 'user' : '')}>{item.who}</span><p>{item.text}<TurnTags captions={session.captions} index={index} /></p><time>{stamp(item.at)}</time></div>)}<button className="text-action" onClick={download}><ArrowDownToLine size={14}/>Download transcript</button></> : <p className="quiet"><FileText size={15}/>No conversation yet.</p>}</div>}
    </section>
    <p className="sr-only" role="status">{session ? `${phaseLabel[session.phase]}. ${latest?.text ?? ''}` : 'Voice studio ready.'}</p>
  </>
}
