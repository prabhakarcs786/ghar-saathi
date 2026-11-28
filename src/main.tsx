import { useEffect, useRef, useState, type FormEvent, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { AudioLines, Check, ChevronDown, Globe2, Home, LayoutDashboard, MapPin, Pause, Play, RotateCcw, Send, X } from 'lucide-react'
import { MotionConfig } from 'motion/react'
import Lenis from 'lenis'
import 'lenis/dist/lenis.css'
import '@fontsource-variable/dm-sans'
import '@fontsource-variable/manrope'
import '@fontsource/ibm-plex-mono/500.css'
import { advance, areas, cancel, confirm, createSession, decide, interrupt, languages, progressing, regionOf, regions, reply, reschedule, samples, slotsFor, syncBookings, type Area, type Booking, type Language, type Session } from './demo'
import { echoOf, listen, voiceSupported } from './voice'
import { call, fromBackend, type BackendSession, type LiveCall } from './gemini'
import { beginWeb, idleWeb, runAgent, webStep, type AgentRun, type AgentSite, type AskKind, type WebView } from './agent'
import { onHelperFrame } from './helper'
import { coordinatorKey, decideOnBackend, KeyRequired, useBackend } from './useBackend'
import { Studio } from './Studio'
import { Operations } from './Operations'
import { Landing } from './Landing'
import { scroller } from './fx'
import './styles.css'
import './landing.css'
import './studio.css'
import './ops.css'

interface Workspace { sessions: Session[]; bookings: Booking[]; current: string | null; next: number; area: Area; language: Language }
const storageKey = 'gharsaathi:studio:v1'
function initial(): Workspace {
  const now = Date.now()
  let earlier = createSession('GS-1041', samples.Hinglish[3], 'Hinglish', areas[0], now - 360000)
  let held = createSession('GS-1042', samples.Tanglish[2], 'Tanglish', areas[1], now - 120000)
  for (let step = 1; step <= 4; step++) { earlier = advance(earlier, earlier.start + step * 1450); held = advance(held, held.start + step * 1200) }
  const booked = confirm(earlier, earlier.start + 22000)
  return { sessions: [booked, held], bookings: syncBookings([], booked, booked.start + 22000), current: null, next: 1043, area: areas[0], language: 'English' }
}
function load(): Workspace {
  try { const saved = JSON.parse(sessionStorage.getItem(storageKey) || 'null'); if (saved && Array.isArray(saved.sessions) && languages.includes(saved.language) && areas.includes(saved.area)) return { ...saved, bookings: saved.bookings?.length ? saved.bookings : saved.sessions.filter((item: Session) => item.trace.some(step => step.tool === 'confirm_booking')).reduce((list: Booking[], item: Session) => syncBookings(syncBookings(list, { ...item, phase: 'confirmed' }, item.start), item, item.ended ?? item.start), []) } } catch { /* Browser storage can be disabled. */ }
  return initial()
}
function Modal({ title, children, close }: { title: string; children: ReactNode; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    dialog?.showModal()
    dialog?.querySelector<HTMLTextAreaElement>('textarea')?.focus()
    return () => { dialog?.close(); if (opener?.isConnected) opener.focus() }
  }, [])
  return <dialog ref={ref} className="dialog" aria-labelledby="dialog-title" onCancel={event => { event.preventDefault(); close() }} onClick={event => { if (event.target === ref.current) { const box = ref.current.getBoundingClientRect(); if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) close() } }}><div className="dialog-head"><h2 id="dialog-title">{title}</h2><button className="icon-button" onClick={close} aria-label="Close dialog" title="Close"><X size={19}/></button></div>{children}</dialog>
}
type Dialog = 'type' | 'slot' | 'cancel' | 'workspace' | 'reset' | 'price' | 'key' | null
type View = 'home' | 'studio' | 'operations'
const currentView = (): View => location.hash === '#operations' ? 'operations' : location.hash === '#studio' ? 'studio' : 'home'
const titles: Record<View, string> = { home: 'Voice booking for home, dining and travel', studio: 'Voice Studio', operations: 'Operations' }
const motionKey = 'gharsaathi:motion-paused'
const locale: Record<Language, string> = { English: 'en-IN', Hindi: 'hi-IN', Hinglish: 'hi-IN', Tamil: 'ta-IN', Tanglish: 'ta-IN' }
export type VoiceMode = 'sim' | 'live' | 'gemini'
const geminiSupported = () => !!navigator.mediaDevices?.getUserMedia && 'AudioWorkletNode' in window
function App() {
  const [workspace, setWorkspace] = useState<Workspace>(load)
  const [view, setView] = useState(currentView)
  const [dialog, setDialog] = useState<Dialog>(null)
  const [sound, setSound] = useState(false)
  const [editing, setEditing] = useState('')
  const [notice, setNotice] = useState('')
  const [paused, setPaused] = useState(() => { try { return localStorage.getItem(motionKey) === '1' } catch { return false } })
  const [mode, setMode] = useState<VoiceMode>('sim')
  const [listening, setListening] = useState(false)
  const [starting, setStarting] = useState(false)
  const [speaking, setSpeaking] = useState(false)
  const [interim, setInterim] = useState('')
  const [noise, setNoise] = useState(0)
  const [noisy, setNoisy] = useState(false)
  const [web, setWeb] = useState<WebView>(idleWeb)
  const stopVoice = useRef<(() => void) | null>(null)
  const liveCall = useRef<LiveCall | null>(null)
  const voiceAttempt = useRef<AbortController | null>(null)
  const typedRun = useRef<AgentRun | null>(null)
  const pendingText = useRef('')
  const pendingDecision = useRef<(() => Promise<void>) | null>(null)
  const backend = useBackend(view === 'operations' || mode === 'gemini')
  const voiceHandlers = useRef({ utter: (_text: string, _clarity?: number) => {}, bargeIn: (_text: string) => {} })
  const said = useRef('')
  const session = workspace.sessions.find(item => item.id === workspace.current)
  const allSessions = [...new Map([...workspace.sessions, ...backend.sessions].map(item => [item.id, item])).values()]
  const allBookings = [...workspace.bookings, ...backend.bookings]
  const priceSession = allSessions.find(item => item.id === editing)
  const go = (target: View) => { location.hash = target; setView(target) }
  useEffect(() => { const change = () => setView(currentView()); window.addEventListener('hashchange', change); return () => window.removeEventListener('hashchange', change) }, [])
  useEffect(() => { document.title = `${titles[view]} · GharSaathi`; window.scrollTo(0, 0) }, [view])
  useEffect(() => { try { localStorage.setItem(motionKey, paused ? '1' : '0') } catch { /* Preference stays in memory. */ } }, [paused])
  useEffect(() => {
    if (view !== 'home') return
    const lenis = new Lenis({ autoRaf: true, lerp: 0.09 })
    scroller.current = lenis
    return () => { lenis.destroy(); scroller.current = null }
  }, [view])
  useEffect(() => { try { sessionStorage.setItem(storageKey, JSON.stringify(workspace)) } catch { /* Keep operating in memory. */ } }, [workspace])
  useEffect(() => {
    const simulated = (item: Session) => item.source !== 'gemini' && progressing(item.phase)
    if (!workspace.sessions.some(simulated)) return
    const delay = workspace.sessions.some(item => item.source !== 'gemini' && item.phase === 'listening') ? 420 : 820
    const timer = setTimeout(() => setWorkspace(previous => ({ ...previous, sessions: previous.sessions.map(item => item.source === 'gemini' ? item : advance(item, Date.now(), previous.sessions)) })), delay)
    return () => clearTimeout(timer)
  }, [workspace.sessions])
  useEffect(() => {
    if (view !== 'studio') {
      stopListening()
      typedRun.current?.stop()
    }
  }, [view])
  useEffect(() => () => { stopListening(); typedRun.current?.stop() }, [])
  // The helper streams the partner tab in the customer's own Chrome straight into Saathi's browser.
  useEffect(() => {
    onHelperFrame(frame => setWeb(previous => previous.helper ? webStep(previous, { type: 'frame', ...frame }, previous.via) : previous))
    return () => onHelperFrame(null)
  }, [])
  const latest = session?.captions.at(-1)
  useEffect(() => {
    if (!sound || !session || session.source === 'gemini' || !latest || latest.who !== 'Saathi' || view !== 'studio' || !('speechSynthesis' in window)) return
    const key = `${session.id}:${latest.at}`
    if (said.current === key) return
    said.current = key
    const speech = new SpeechSynthesisUtterance(latest.text); speech.lang = locale[session.language]
    speechSynthesis.speak(speech)
    return () => speechSynthesis.cancel()
  }, [sound, latest, session?.id, session?.language, view])
  useEffect(() => { if (!notice) return; const timer = setTimeout(() => setNotice(''), 3500); return () => clearTimeout(timer) }, [notice])
  function start(text: string, clarity = 1) {
    if (mode === 'gemini') { sayLive(text); return }
    if ('speechSynthesis' in window) speechSynthesis.cancel()
    setWorkspace(previous => { const next = createSession(`GS-${previous.next}`, text.trim(), previous.language, previous.area, Date.now(), clarity); return { ...previous, current: next.id, next: previous.next + 1, sessions: [...previous.sessions, next] } })
    setDialog(null); go('studio')
    requestAnimationFrame(() => {
      const consolePanel = document.querySelector<HTMLElement>('.console')
      if (consolePanel && consolePanel.getBoundingClientRect().top < 0) {
        consolePanel.focus({ preventScroll: true }); consolePanel.scrollIntoView({ block: 'start' })
      }
    })
  }
  function update(id: string, change: (item: Session) => Session) {
    setWorkspace(previous => {
      let bookings = previous.bookings
      const sessions = previous.sessions.map(item => { if (item.id !== id) return item; const next = change(item); bookings = syncBookings(bookings, next); return next })
      return { ...previous, sessions, bookings }
    })
  }
  function approve(id: string, yes: boolean) {
    const live = allSessions.find(item => item.id === id)?.source === 'gemini'
    if (live) { void decideLive(id, yes); return }
    update(id, item => decide(item, yes)); setNotice(yes ? `${id}: estimate approved` : `${id}: estimate declined`)
  }
  async function decideLive(id: string, yes: boolean, price?: [number, number]) {
    const approval = backend.approvals.find(item => item.session_id === id)
    if (!approval) { setNotice(`${id} is no longer waiting for a decision.`); return }
    const run = async () => { await decideOnBackend(approval.id, yes, price); setNotice(yes ? `${id}: estimate approved · Saathi will tell the caller` : `${id}: estimate declined · Saathi will tell the caller`) }
    await attempt(run)
  }
  async function attempt(run: () => Promise<void>) {
    try { await run() } catch (error) {
      if (error instanceof KeyRequired) { pendingDecision.current = run; setNotice(error.message); setDialog('key'); return }
      setNotice(error instanceof Error ? error.message : 'The decision could not be saved.')
    }
  }
  // Keeps the Voice Studio in step with the server's copy of a Gemini Live session.
  function upsert(item: BackendSession) {
    const next = fromBackend(item)
    setWorkspace(previous => ({ ...previous, current: next.id, sessions: previous.sessions.some(entry => entry.id === next.id) ? previous.sessions.map(entry => entry.id === next.id ? next : entry) : [...previous.sessions, next] }))
  }
  // In Gemini Live mode every typed request and button press becomes the customer's words in the call.
  function sayLive(text: string) {
    setDialog(null); go('studio')
    if (typedRun.current) { setNotice('Finish the website booking or stop it before starting a call.'); return }
    if (liveCall.current && !starting) { liveCall.current.say(text); return }
    if (session?.source === 'gemini' && mode !== 'gemini') { setNotice('This live call has ended. Switch to Gemini Live and start a new call to make changes.'); return }
    pendingText.current = text
    if (voiceAttempt.current && starting) return
    void toggleTalk()
  }
  // True when the customer talks over Saathi's read-back with new words rather than its echo.
  function talkingOver(heard: string) {
    if (!('speechSynthesis' in window) || !speechSynthesis.speaking) return false
    const spoken = session?.captions.at(-1)
    return !(spoken?.who === 'Saathi' && echoOf(heard, spoken.text))
  }
  function bargeIn(heard: string) {
    if (!talkingOver(heard)) return
    speechSynthesis.cancel()
    if (session) update(session.id, interrupt)
  }
  function utter(text: string, clarity = 1) {
    const clean = text.trim()
    if (!clean) return
    if (mode === 'gemini' || session?.source === 'gemini') { sayLive(clean); return }
    const speaking = 'speechSynthesis' in window && speechSynthesis.speaking
    if (speaking && !talkingOver(clean)) return
    if (speaking) speechSynthesis.cancel()
    const base = session && speaking ? interrupt(session) : session
    const next = base && reply(base, clean, Date.now(), clarity)
    if (base && next) { update(base.id, () => next); return }
    if (session && base && base !== session) update(session.id, () => base)
    start(clean, clarity)
  }
  voiceHandlers.current = { utter, bargeIn }
  function callSaathi(text: string) {
    if (liveCall.current && !starting) { if (text) liveCall.current.say(text); return }
    if (mode !== 'gemini') setVoiceMode('gemini')
    pendingText.current = text
    if (starting) return
    setStarting(true)
    void startGemini()
  }
  function webStart(task: string, site?: AgentSite) {
    if (typedRun.current || starting) return
    if (task && site?.real && !liveCall.current) {
      stopListening()
      setWeb(beginWeb('typed', task))
      const run = runAgent(task, site.key, workspace.area, event => {
        if (typedRun.current !== run) return
        setWeb(previous => webStep(previous, event, 'typed'))
        if (event.type === 'done' || event.type === 'error') typedRun.current = null
      })
      typedRun.current = run
      return
    }
    if (!task && site?.key === 'urbancompany') callSaathi('Use Urban Company for my home service.')
    else callSaathi(task && site ? `${task} Use ${site.name.replace(' (demo)', '')}.` : task)
  }
  function webAnswer(kind: AskKind, value: string) {
    const decision = kind === 'confirm' || kind === 'check'
    if (kind !== 'choice' && !decision) setWeb(previous => previous.ask ? { ...previous, ask: { ...previous.ask, sent: true } } : previous)
    if (typedRun.current) { typedRun.current.answer(kind, value); return }
    // Approvals and choices are the customer's own words in the call; the server checks a yes before the final click.
    if (decision) sayLive(value === 'yes' ? (kind === 'confirm' ? 'Yes, book it on the website.' : 'Yes, go ahead with that step.') : 'No, do not book it.')
    else if (kind === 'choice') sayLive(value)
    else liveCall.current?.agentAnswer(kind, value)
  }
  function webStop() {
    if (typedRun.current) typedRun.current.stop()
    else liveCall.current?.agentStop()
  }
  function webPause() {
    if (typedRun.current) typedRun.current.pause()
    else liveCall.current?.agentPause()
  }
  // Tapping a partner answers Saathi's question in the customer's own words.
  function webPick(site: AgentSite) { if (liveCall.current) sayLive(`Use ${site.name.replace(' (demo)', '')}.`) }
  const callEnded = (previous: WebView) => previous.state === 'running' && previous.via === 'call' ? webStep(previous, { type: 'error', message: 'The call ended, so Saathi stopped using the website. Nothing more was clicked.' }, 'call') : previous.choices ? { ...previous, choices: undefined } : previous
  function clearVoice() {
    stopVoice.current = null; liveCall.current = null; pendingText.current = ''
    setStarting(false); setListening(false); setSpeaking(false); setInterim(''); setNoise(0)
    setWeb(callEnded)
  }
  function stopListening() {
    const attempt = voiceAttempt.current
    voiceAttempt.current = null
    attempt?.abort()
    stopVoice.current?.()
    clearVoice()
  }
  async function startCall(attempt: AbortController) {
    let ready = false
    const flush = () => { if (ready && liveCall.current && pendingText.current) { liveCall.current.say(pendingText.current); pendingText.current = '' } }
    const opened = await call(workspace.language, workspace.area, {
      onReady: item => { ready = true; upsert(item); setListening(true); setStarting(false); flush() },
      onSession: upsert,
      onCaption: (who, text, final) => {
        if (!final) { setInterim(text); return }
        setInterim('')
        setWorkspace(previous => ({ ...previous, sessions: previous.sessions.map(item => item.id !== previous.current ? item : { ...item, captions: [...item.captions, { who: who === 'agent' ? 'Saathi' : 'You', text, at: Date.now() }] }) }))
      },
      onSpeaking: setSpeaking,
      onNoise: setNoise,
      onStall: () => setNotice('Saathi didn’t answer. Say it again, type it, or end the call and start a new one.'),
      onError: setNotice,
      onAgent: event => setWeb(previous => webStep(previous, event, 'call')),
      onClose: () => {
        if (voiceAttempt.current !== attempt) return
        voiceAttempt.current = null
        clearVoice()
      },
    }, attempt.signal)
    if (voiceAttempt.current !== attempt) { opened.stop(); return }
    liveCall.current = opened
    stopVoice.current = opened.stop
    flush()
  }
  async function startGemini() {
    if (voiceAttempt.current) return
    const attempt = new AbortController()
    voiceAttempt.current = attempt
    try { await startCall(attempt) } catch (error) {
      if (voiceAttempt.current !== attempt) return
      voiceAttempt.current = null
      clearVoice()
      setNotice(error instanceof Error && error.name === 'NotAllowedError' ? 'Microphone access was blocked. Allow it in your browser settings to talk to Saathi.' : 'Could not start the call. Check that the backend is running.')
    }
  }
  async function toggleTalk() {
    if (typedRun.current) { setNotice('Finish the website booking or stop it before starting a call.'); return }
    if (stopVoice.current) { stopListening(); return }
    if (starting) return
    setStarting(true)
    if (mode === 'gemini') { await startGemini(); return }
    const attempt = new AbortController()
    voiceAttempt.current = attempt
    try {
      const stop = await listen(workspace.language, {
        onInterim: text => { if (!attempt.signal.aborted) { setInterim(text); if (text) voiceHandlers.current.bargeIn(text) } },
        onFinal: (text, clarity) => { if (!attempt.signal.aborted) { setInterim(''); voiceHandlers.current.utter(text, clarity) } },
        onNoise: level => { if (!attempt.signal.aborted) setNoise(level) },
        onError: message => { if (!attempt.signal.aborted) { stopListening(); setNotice(message) } },
      })
      if (attempt.signal.aborted) { stop(); return }
      stopVoice.current = stop
      setListening(true)
    } catch (error) {
      if (voiceAttempt.current !== attempt) return
      voiceAttempt.current = null
      setNotice(error instanceof Error && error.name !== 'NotAllowedError' ? error.message : 'Microphone access was blocked. Allow it in your browser settings to talk to Saathi.')
    } finally { if (!attempt.signal.aborted) setStarting(false) }
  }
  function setVoiceMode(next: VoiceMode) {
    if (next !== mode) stopListening()
    if (next === 'live' && 'speechSynthesis' in window) setSound(true)
    setMode(next)
  }
  function typeRequest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const text = String(new FormData(event.currentTarget).get('request') || '').trim(); if (!text) return
    setDialog(null); utter(text)
  }
  const close = () => setDialog(null)
  const home = view === 'home'
  const skipToMain = (event: ReactMouseEvent) => { event.preventDefault(); const target = document.getElementById('main'); target?.focus({ preventScroll: true }); target?.scrollIntoView() }
  return <MotionConfig reducedMotion={paused ? 'always' : 'user'}><div className={'app-shell' + (home ? ' is-home' : '') + (view === 'studio' ? ' is-studio' : '') + (view === 'operations' ? ' is-ops' : '') + (paused ? ' motion-paused' : '')}><a className="skip" href="#main" onClick={skipToMain}>Skip to content</a>
    <header className="masthead on-dark"><div className="mast-inner"><a className="brand" href="#home" aria-label="GharSaathi home"><img src="/mark.svg" width="36" height="36" alt=""/>Ghar<span>Saathi</span></a>
      <nav className="main-nav" aria-label="Primary">{([['home', Home, 'Overview'], ['studio', AudioLines, 'Voice Studio'], ['operations', LayoutDashboard, 'Operations']] as const).map(([target, Icon, label]) => <a key={target} href={`#${target}`} className={view === target ? 'selected' : ''} aria-current={view === target ? 'page' : undefined}><Icon size={16}/>{label}</a>)}</nav>
      <div className="header-end"><button className="motion-toggle" onClick={() => setPaused(value => !value)} aria-pressed={paused} title={paused ? 'Play animations' : 'Pause animations'}>{paused ? <Play size={14}/> : <Pause size={14}/>}<span>{paused ? 'Play motion' : 'Pause motion'}</span></button><span className="online"><i/>{web.state === 'running' && web.partner?.real ? 'Live website' : 'Studio online'}</span><span className="header-line"/><button className="avatar" title="Workspace settings" aria-label="Workspace settings" onClick={() => setDialog('workspace')}>GS</button></div>
    </div></header>
    {!home && <div className="studio-backdrop" aria-hidden="true"><span className="blob b1"/><span className="blob b2"/><span className="blob b3"/><div className="studio-floor"><div className="floor-grid"/></div></div>}
    {home ? <main id="main" tabIndex={-1}><Landing paused={paused} onStudio={() => go('studio')} onOps={() => go('operations')}/></main> :
    <main id="main" className="main" tabIndex={-1}><div className="page-intro"><div><div className="overline workspace-label"><span className="short-rule"/>{view === 'studio' ? 'CUSTOMER WORKSPACE' : 'COORDINATOR WORKSPACE'}</div><h1>{view === 'studio' ? 'Voice Studio' : 'Operations'}</h1><p>{view === 'studio' ? 'Home services, tables and travel, one conversation away.' : 'A live view of your agent’s work, decisions and handoffs.'}</p></div>
      {view === 'studio' ? <div className="page-filters"><label className="location"><MapPin size={15}/><span className="sr-only">Service area for new sessions</span><select value={workspace.area} onChange={event => setWorkspace(previous => ({ ...previous, area: event.target.value as Area }))}>{regions.map(region => <optgroup key={region} label={region}>{areas.filter(area => regionOf(area) === region).map(area => <option key={area} value={area}>{area}, {region}</option>)}</optgroup>)}</select><ChevronDown size={12}/></label><span className="filter-divider"/><label className="language"><Globe2 size={16}/><span className="sr-only">Session language</span><select value={workspace.language} onChange={event => setWorkspace(previous => ({ ...previous, language: event.target.value as Language }))}>{languages.map(language => <option key={language}>{language}</option>)}</select><ChevronDown size={12}/></label></div> : <span className={'demo-badge' + (backend.online ? ' online-badge' : '')}><i/>{backend.online ? 'Live backend + demo data' : 'Simulated telemetry'}</span>}
    </div>
    {view === 'studio' ? <Studio session={session} language={workspace.language} area={workspace.area} sound={sound} paused={paused} voice={{ mode, supported: mode === 'gemini' ? geminiSupported() : voiceSupported(), listening, starting, speaking, interim, noise, noisy, setNoisy, setMode: setVoiceMode, onTalk: () => { void toggleTalk() } }} onReply={text => utter(text)} toggleSound={() => { if (!('speechSynthesis' in window)) { setNotice('Speech playback is unavailable in this browser. Captions are enabled.'); return } said.current = ''; setSound(value => !value); if (sound) speechSynthesis.cancel() }} onStart={text => start(text, noisy ? 0.45 : 1)} onType={() => setDialog('type')} onCancel={() => setDialog('cancel')} onConfirm={() => { if (session?.source === 'gemini') sayLive('Yes, please confirm the booking.'); else if (session) update(session.id, item => confirm(item)) }} onSlot={() => setDialog('slot')} onNew={() => setWorkspace(previous => ({ ...previous, current: null }))} onOps={() => go('operations')} web={web} onWebStart={webStart} onWebPick={webPick} onWebAnswer={webAnswer} onWebPause={webPause} onWebStop={webStop}/> : <Operations sessions={allSessions} bookings={allBookings} paused={paused} backend={backend.online} onOpen={id => { setWorkspace(previous => ({ ...previous, current: id })); go('studio'); window.scrollTo({ top: 0 }) }} onDecide={approve} onPrice={id => { setEditing(id); setDialog('price') }}/>}
    </main>}<footer className="footer"><div><AudioLines size={15}/><strong>GharSaathi</strong><span className="footer-slash">/</span>Voice workspace</div><span><i/>Interactive demo</span></footer>
    {dialog === 'type' && <Modal title={session?.phase === 'clarify' ? 'Add a request detail' : 'Type a request'} close={close}><form onSubmit={typeRequest}><label className="form-field">Your request<textarea name="request" autoFocus required maxLength={280} placeholder="My kitchen tap is leaking…" rows={3}/></label><div className="form-meta"><span>{workspace.language}</span><span>{workspace.area}</span></div><button className="button primary"><Send size={15}/>Send request</button></form></Modal>}
    {dialog === 'slot' && session && <Modal title="Change time slot" close={close}><form onSubmit={event => { event.preventDefault(); const slot = String(new FormData(event.currentTarget).get('slot')); if (session.source === 'gemini') { sayLive(`Please change the time to ${slot}.`); return } update(session.id, item => reschedule(item, slot)); close() }}><fieldset className="slot-list"><legend>Available demo slots</legend>{slotsFor(session.category).map(slot => <label key={slot}><input type="radio" name="slot" value={slot} defaultChecked={slot === session.slot}/>{slot}</label>)}</fieldset><button className="button primary"><Check size={16}/>Update draft</button></form></Modal>}
    {dialog === 'cancel' && session && <Modal title={session.phase === 'confirmed' ? 'Cancel this booking?' : 'End this session?'} close={close}><p>{session.id} will close with nothing booked.</p><div className="dialog-actions"><button className="button secondary" onClick={close}>Keep session</button><button className="button primary" onClick={() => { if (session.source === 'gemini') { sayLive('Please cancel it.'); return } update(session.id, item => cancel(item)); close() }}>Yes, cancel</button></div></Modal>}
    {dialog === 'price' && priceSession?.price && <Modal title="Review estimate" close={close}><p>{priceSession.id} · {priceSession.provider}</p><form onSubmit={event => { event.preventDefault(); const form = event.currentTarget; const data = new FormData(form); const low = Number(data.get('low')), high = Number(data.get('high')); if (high < low) { const input = form.elements.namedItem('high') as HTMLInputElement; input.setCustomValidity('Maximum must be at least the minimum.'); input.reportValidity(); return } close(); if (priceSession.source === 'gemini') { void decideLive(priceSession.id, true, [low, high]); return } update(priceSession.id, item => decide(item, true, [low, high])); setNotice('Revised estimate approved') }}><div className="price-inputs"><label className="form-field">Minimum (₹)<input name="low" type="number" min="1" required defaultValue={priceSession.price[0]}/></label><label className="form-field">Maximum (₹)<input name="high" type="number" min="1" required defaultValue={priceSession.price[1]} onInput={event => event.currentTarget.setCustomValidity('')}/></label></div><button className="button primary"><Check size={16}/>Approve estimate</button></form></Modal>}
    {dialog === 'workspace' && <Modal title="Workspace settings" close={close}><p>Simulated and Browser mic sessions use the local demo. Website bookings on Uber, Ola, District, Zomato, Swiggy Dineout and redBus use your own Chrome tab and partner account. Gemini Live calls run on the GharSaathi backend.</p><p>Spoken read-back uses your browser’s available voices. Operations includes two example sessions.</p><button className="button secondary" onClick={() => setDialog('reset')}><RotateCcw size={15}/>Reset demo data</button></Modal>}
    {dialog === 'reset' && <Modal title="Reset this demo?" close={close}><p>Your conversations and bookings in this tab will be replaced by the two example sessions.</p><div className="dialog-actions"><button className="button secondary" onClick={close}>Keep data</button><button className="button primary" onClick={() => { setWorkspace(initial()); close(); setNotice('Demo reset'); go('studio') }}>Reset demo</button></div></Modal>}
    {dialog === 'key' && <Modal title="Coordinator key" close={() => { pendingDecision.current = null; close() }}><p>Decisions on live Gemini calls are checked by the backend. Enter the <code>GHARSAATHI_COORDINATOR_KEY</code> from <code>backend/.env</code>. It is kept only for this browser tab.</p><form onSubmit={event => { event.preventDefault(); coordinatorKey.set(String(new FormData(event.currentTarget).get('key')).trim()); close(); const retry = pendingDecision.current; pendingDecision.current = null; if (retry) void attempt(retry) }}><label className="form-field">Coordinator key<input name="key" type="password" autoComplete="off" required autoFocus/></label><button className="button primary"><Check size={16}/>Save and continue</button></form></Modal>}
    <div className={notice ? 'toast' : 'sr-only'} role="status">{notice}</div>
  </div></MotionConfig>
}
// Live reloads re-run this module; reuse the root instead of mounting a second app.
const root: Root = import.meta.hot?.data.root ?? createRoot(document.getElementById('root')!)
if (import.meta.hot) import.meta.hot.data.root = root
root.render(<App/>)
