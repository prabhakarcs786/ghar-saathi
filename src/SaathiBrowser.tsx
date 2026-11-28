import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from 'react'
import { AlertTriangle, ArrowRight, Check, CheckCircle2, Globe, Info, KeyRound, LockKeyhole, LogOut, MessageSquareText, Mic, MonitorSmartphone, MousePointer2, PanelRightOpen, PlugZap, ShieldAlert, ShieldCheck, Square, X } from 'lucide-react'
import { agentSites, forgetSignIn, publicUrl, type AgentAsk, type AgentSite, type AskKind, type Partner, type PartnerKind, type WebView } from './agent'
import { regionOf, type Area, type Language } from './demo'
import { apiBase } from './gemini'
import { focusPartnerTab, helperStatus, minimumHelperVersion, onHelperReady, urbanHelperStatus, urbanHelperVersion } from './helper'

const brand: Record<string, string> = { urbancompany: '#292438', dineout: '#0f766e', district: '#65409e', zomato: '#e23744', swiggy: '#fc8019', uber: '#111111', ola: '#9aa80a', redbus: '#d84e55', gharsaathi: '#10b981' }
const kindName: Record<PartnerKind, string> = { home: 'home service', table: 'table', cab: 'cab', bus: 'bus' }
const websiteName: Record<PartnerKind, string> = { home: 'home service', table: 'restaurant', cab: 'cab', bus: 'bus' }
const delhi = (area: Area) => regionOf(area) === 'Delhi NCR'
const spokenTable: Record<Language, (place: string) => string> = {
  English: place => `Book a table at ${place} for 4 people tomorrow at 8 PM.`,
  Hinglish: place => `${place} mein kal raat 8 baje 4 logon ka table book karo.`,
  Hindi: place => `${place} में कल रात 8 बजे 4 लोगों की टेबल बुक करो।`,
  Tamil: place => `${place}-ல நாளை இரவு 8 மணிக்கு 4 பேருக்கு டேபிள் புக் பண்ணுங்க.`,
  Tanglish: place => `${place} la naalai night 8 manikku 4 perukku table book pannunga.`,
}
function example(kind: PartnerKind, language: Language, area: Area): string {
  if (kind === 'home') return `Show me plumbing options for a leaking tap in ${area} on Urban Company.`
  if (kind === 'cab') return delhi(area) ? 'Book a cab from Connaught Place to Saket now.' : 'Book a cab from Indiranagar to Koramangala now.'
  if (kind === 'bus') return delhi(area) ? 'Book one bus seat from Delhi to Jaipur tomorrow night.' : 'Book one bus seat from Bengaluru to Chennai tomorrow night.'
  return spokenTable[language](delhi(area) ? 'Chandni Dhaba' : 'Malgudi Mess')
}
const askTitle: Record<AskKind, string> = {
  phone: 'Type your mobile number', otp: 'Type the OTP you received', choice: 'Saathi is asking you', confirm: 'Approve this booking?', check: 'Allow this step?', takeover: 'Saathi needs your help',
}

interface Props {
  view: WebView; area: Area; language: Language; starting: boolean; inCall: boolean
  request?: { kind: PartnerKind }
  onStart: (task: string, site?: AgentSite) => void; onPick: (site: AgentSite) => void; onAnswer: (kind: AskKind, value: string) => void; onPause: () => void; onStop: () => void
}

export function SaathiBrowser({ view, area, language, request, starting, inCall, onStart, onPick, onAnswer, onPause, onStop }: Props) {
  const [sites, setSites] = useState<AgentSite[]>([])
  const [offline, setOffline] = useState(false)
  const [selected, setSelected] = useState('')
  const [task, setTask] = useState('')
  const [requestingControl, setRequestingControl] = useState(false)
  const [picker, setPicker] = useState<PartnerKind | 'all' | null>(null)
  const helper = useSyncExternalStore(onHelperReady, helperStatus)
  const urbanHelper = useSyncExternalStore(onHelperReady, urbanHelperStatus)
  const shell = useRef<HTMLElement>(null)
  // Real partners refuse cloud browsers, so on the published site they run in the customer's Chrome through the helper.
  const statusFor = (site: AgentSite) => site.key === 'urbancompany' ? urbanHelper : helper
  const usable = (site: AgentSite) => site.real ? statusFor(site) === 'ready' : site.available || site.key === 'gharsaathi'
  const running = view.state === 'running'
  const byCall = view.via === 'call'
  const filter = picker === 'all' ? null : picker
  const tiles = view.choices?.partners ?? (filter ? sites.filter(item => item.real && item.kind === filter) : sites)
  const urbanUpdate = urbanHelper === 'update' && tiles.some(site => site.key === 'urbancompany')
  const showTiles = !running && (!!view.choices || !!picker || !view.frame)
  const chosen = sites.find(item => item.key === selected)
  const sample = (chosen?.real && chosen.kind === 'table') || filter === 'table'
    ? `Book a table for 2 near ${area} tomorrow at 8 PM.`
    : example(chosen?.kind ?? filter ?? 'table', language, area)
  const privateTab = running && view.helper && view.ask?.kind === 'takeover'
  const nativeSplit = running && view.helper && view.split
  const directTask = !!chosen?.real && !inCall && !!task.trim()
  const latest = [...view.lines].reverse().find(line => line.tone === 'step' || line.tone === 'status')

  const refresh = () => agentSites().then(list => { setSites(list); setOffline(false) }).catch(() => setOffline(true))
  useEffect(() => { void refresh() }, [view.state])
  useEffect(() => { if (privateTab || !running) setRequestingControl(false) }, [privateTab, running])
  // Saathi's question about partners, or a run it starts, brings its browser into view.
  useEffect(() => {
    if (running || view.choices) { setPicker(null); shell.current?.scrollIntoView({ block: 'start' }) }
  }, [running, view.choices])
  useEffect(() => {
    if (!request) return
    setPicker(request.kind)
    setSelected('')
    setTask('')
    shell.current?.focus({ preventScroll: true })
    shell.current?.scrollIntoView({ block: 'start' })
  }, [request])

  function pick(site: AgentSite) {
    if (!usable(site)) return
    setSelected(site.key)
    if (inCall || view.choices) onPick(site)
  }
  function start(event: FormEvent) {
    event.preventDefault()
    // An empty box just starts the call: the customer says what to book, in their own words.
    if (!running && (task.trim() || !inCall)) onStart(task.trim(), chosen)
    setTask('')
  }
  const pill = running ? (privateTab ? 'You have control' : view.ask ? 'Waiting for you' : view.helper ? 'Saathi has control' : 'Live') : view.choices ? 'Choose a partner' : view.state === 'done' ? (view.result?.reference ? 'Booked' : 'Finished') : view.state === 'failed' ? 'Stopped' : 'Ready'
  const address = showTiles ? null : view.frame ? publicUrl(view.frame.url) : view.partner ? view.partner.host : null

  return <section ref={shell} tabIndex={-1} className={'sbrowser panel ' + view.state + (nativeSplit ? ' native-split' : '') + (view.choices ? ' choosing' : '')} aria-labelledby="sbrowser-title">
    <div className="sbrowser-head">
      <span className="section-glyph"><Globe size={17} /></span>
      <div>
        <h2 id="sbrowser-title">Saathi’s browser</h2>
        <p>Watch Saathi use the partner website. Take control for payment and hand the tab back when you’re ready.</p>
      </div>
      <span className={'pill sbrowser-pill ' + view.state + (view.ask || view.choices ? ' waiting' : '')}>{(running || view.choices) && <i />}{pill}</span>
    </div>

    <div className="sbrowser-body">
      <div className="sbrowser-window">
        <div className="sbrowser-chrome">
          <div className="sbrowser-address" title={address ?? undefined}>
            {address ? <><LockKeyhole size={12} /><span>{address}</span></> : <><Globe size={14} /><span>Partner websites</span></>}
          </div>
          {running ? <button className="sbrowser-stop" onClick={onStop} title="Stop the website agent. Nothing more is clicked."><Square size={12} />Stop</button>
            : chosen?.saved_login ? <span className="sbrowser-signed"><KeyRound size={11} />Signed in</span> : null}
        </div>
        <div className="sbrowser-viewport">
          {showTiles ? <div className="sbrowser-newtab">
            {offline ? <p className="sbrowser-offline"><AlertTriangle size={14} />Saathi’s browser needs the GharSaathi backend. Start it, or use the published site.</p> : <>
              <h3>{view.choices ? `Which app should Saathi use for your ${kindName[view.choices.kind]}?` : filter ? `Choose a ${websiteName[filter]} website` : 'Partners Saathi can book on'}</h3>
              {filter && <button className="sbrowser-all" onClick={() => { setPicker('all'); setSelected('') }}>Show all partners</button>}
              {view.choices && <p className="sbrowser-hint">{inCall ? 'Say its name on the call, or tap it.' : 'Tap one, or say its name.'}</p>}
              <div className="sbrowser-tiles" role="list" aria-label="Partner websites">
                {tiles.map(site => {
                  const ok = usable(site)
                  const tag = !ok ? (statusFor(site) === 'update' ? 'Update helper' : 'Needs the helper') : site.key === 'gharsaathi' ? 'Demo partners' : !site.real ? 'Demo site' : 'In your Chrome'
                  return <div role="listitem" key={site.key}>
                    <button className={'sbrowser-tile' + (selected === site.key && !view.choices ? ' selected' : '') + (ok ? '' : ' off')} onClick={() => pick(site)} disabled={!ok} aria-pressed={view.choices ? undefined : selected === site.key}
                      title={ok ? (site.host || site.name) : `A current GharSaathi helper is needed to use ${site.name} in this window.`}>
                      <b style={{ background: brand[site.key] ?? '#334155' }}>{site.name[0]}</b>
                      <strong>{site.name.replace(' (demo)', '')}</strong>
                      <span>{site.host || 'GharSaathi'}</span>
                      <em className={site.real && ok ? 'real' : ''}>{tag}</em>
                    </button>
                  </div>
                })}
              </div>
              {(helper === 'update' || urbanUpdate) && <div className="sbrowser-install">
                <strong><PlugZap size={15} />Update the GharSaathi helper</strong>
                <p>{urbanUpdate ? `Install version ${urbanHelperVersion} or newer to use Urban Company.` : `Install version ${minimumHelperVersion} or newer to use this partner in Chrome.`}</p>
                <ol>
                  <li><a href={`${apiBase}/api/helper.zip`} download>Download the helper</a> again and unzip it over the old folder.</li>
                  <li>Open <code>chrome://extensions</code> and press the reload button on GharSaathi helper, then reload this page.</li>
                </ol>
              </div>}
              {helper === 'missing' && tiles.some(site => site.real) && <details className="sbrowser-install" open={filter ? true : undefined}>
                <summary>Connect real partners in Chrome</summary>
                <ol>
                  <li><a href={`${apiBase}/api/helper.zip`} download>Download the helper</a> and unzip it.</li>
                  <li>Open <code>chrome://extensions</code>, turn on Developer mode and choose <b>Load unpacked</b>, then pick the unzipped folder.</li>
                  <li>Reload this page.</li>
                </ol>
              </details>}
              {!view.choices && <blockquote>“{sample}”</blockquote>}
            </>}
          </div> : privateTab && view.ask ? <div className="sbrowser-private" role="group" aria-labelledby="sbrowser-private-title">
            <LockKeyhole size={27} />
            <h3 id="sbrowser-private-title">You have control</h3>
            <p>{view.ask.reason}</p>
            <p>Complete your changes on {view.partner?.name ?? 'the partner website'}. Return here when the partner page is ready for Saathi to see.</p>
            <div className="answer-row">
              <button className="button secondary" disabled={view.ask.sent} onClick={focusPartnerTab}><PanelRightOpen size={15} />Show partner tab</button>
              <button className="button primary" disabled={view.ask.sent} onClick={() => onAnswer('takeover', 'resume')}><ArrowRight size={15} />{view.ask.sent ? 'Reconnecting…' : 'Resume Saathi'}</button>
            </div>
          </div> : nativeSplit ? <div className="sbrowser-private sbrowser-split"><PanelRightOpen size={25} /><h3>{view.partner?.name} is open beside Studio</h3><p>Follow Saathi’s actions in the partner tab.</p></div> : <div className="sbrowser-page">
            {view.frame ? <img src={view.frame.image} alt={running ? 'Live view of the partner website Saathi is using' : 'Last view of the partner website'} />
              : <div className="sbrowser-blank"><Globe size={30} /><p>{running ? `Opening ${view.partner?.host ?? 'the partner website'}…` : 'Idle'}</p></div>}
            {running && view.cursor && <span key={view.cursor.id} className="sbrowser-cursor" style={{ left: `${view.cursor.x / 10}%`, top: `${view.cursor.y / 10}%` }} aria-hidden="true"><MousePointer2 size={20} /><i /></span>}
          </div>}
          {running && view.ask && !privateTab && <AskCard key={view.ask.kind} ask={view.ask} inCall={byCall} partner={view.partner} onAnswer={onAnswer} />}
        </div>
        <div className="sbrowser-status" aria-live="polite">{privateTab ? (byCall ? 'Private control · microphone and page capture paused' : 'Private control · page capture paused') : running ? (latest?.text ?? 'Starting…') : view.choices ? 'Waiting for your choice' : view.result ? view.result.text : 'Idle'}</div>
      </div>

      <div className="sbrowser-side">
        {running && view.helper && view.partner && !privateTab && <div className="sbrowser-local"><MonitorSmartphone size={15} /><div><strong>Saathi has control</strong><span>{nativeSplit ? 'Chrome split view' : 'Live preview from your partner tab. Take control to open it, then come back to Studio to resume.'}</span><button className="text-action" disabled={requestingControl} onClick={() => { setRequestingControl(true); onPause() }}>{requestingControl ? 'Pausing Saathi…' : 'Take control'}</button></div></div>}
        {view.result && !running && <div className={'agent-result ' + (view.result.reference ? 'ok' : view.result.ok ? 'info' : 'bad')} role="status">
          {view.result.reference ? <CheckCircle2 size={18} /> : view.result.ok ? <Info size={18} /> : <AlertTriangle size={18} />}
          <span>{view.result.ok && view.result.reference ? <><b>Booked · {view.result.reference}</b>{view.partner && ` · Confirmed on ${view.partner.name}`}</> : view.result.text}</span>
        </div>}
        {!running && !offline && <form className="sbrowser-task" onSubmit={start}>
          {!showTiles && <button type="button" className="text-action" onClick={() => setPicker('all')}>Choose another partner</button>}
          <label htmlFor="sbrowser-task">{inCall ? 'Or type it into the call' : 'Booking request'}{chosen && ` · ${chosen.name}`}</label>
          <div className="answer-row">
            <input id="sbrowser-task" value={task} onChange={event => setTask(event.target.value)} maxLength={300} placeholder={sample} />
            <button className="button primary" disabled={starting || (!!filter && !chosen) || (!!chosen && !usable(chosen)) || (inCall && !task.trim())}>{directTask ? <ArrowRight size={15} /> : <Mic size={15} />}{starting ? 'Connecting…' : inCall ? 'Send' : directTask ? 'Start booking' : task.trim() ? 'Ask Saathi' : 'Talk to Saathi'}</button>
          </div>
        </form>}
        {view.task && <p className="sbrowser-goal"><b>Task</b>{view.task}</p>}
        <ol className="agent-log" aria-label="Saathi’s steps on the website">
          {view.lines.map(line => <li key={line.id} className={line.tone}>{line.tone === 'blocked' ? <ShieldCheck size={13} /> : line.tone === 'ask' ? <MessageSquareText size={13} /> : line.tone === 'error' ? <X size={13} /> : <Check size={13} />}<span>{line.text}</span></li>)}
          {!view.lines.length && <li className="status quiet"><span>Each step Saathi takes on the website appears here.</span></li>}
        </ol>
        {(chosen?.saved_login || chosen?.profile) && !running && <button className="text-action" onClick={() => { void forgetSignIn(chosen.key).then(refresh) }}><LogOut size={13} />{chosen.local ? `Clear Saathi’s ${chosen.name} browser data` : `Forget my ${chosen.name.replace(' (demo)', '')} sign-in`}</button>}
      </div>
    </div>
  </section>
}

function AskCard({ ask, inCall, partner, onAnswer }: { ask: AgentAsk; inCall: boolean; partner?: Partner; onAnswer: (kind: AskKind, value: string) => void }) {
  const [value, setValue] = useState('')
  const submit = (event: FormEvent) => { event.preventDefault(); if (value.trim()) onAnswer(ask.kind, value.trim()) }
  const decision = ask.kind === 'confirm' || ask.kind === 'check'
  return <div className={'sbrowser-ask' + (decision ? ' decision' : '')} role="alertdialog" aria-labelledby="sbrowser-ask-title">
    <strong id="sbrowser-ask-title">{askTitle[ask.kind]}</strong>
    {decision ? <>
      <p>{ask.summary}</p>
      {ask.kind === 'confirm' && partner?.real && <p className="sbrowser-real"><ShieldAlert size={14} /><span>A real booking on your {partner.name} account. Only you can enter payment details on the partner site.</span></p>}
      <div className="answer-row">
        <button className="button primary" onClick={() => onAnswer(ask.kind, 'yes')}><Check size={15} />{ask.kind === 'confirm' ? 'Yes, book it' : 'Allow'}</button>
        <button className="button secondary" onClick={() => onAnswer(ask.kind, 'no')}><X size={15} />{ask.kind === 'confirm' ? 'No, don’t book' : 'Stop'}</button>
      </div>
      {inCall && <small>Or just say “haan” or “no” on the call. Saathi checks your words before the final click.</small>}
    </> : ask.kind === 'choice' ? <form onSubmit={event => { submit(event); setValue('') }}>
      <p>{ask.reason}</p>
      <div className="answer-row">
        <input aria-label="Your answer" value={value} onChange={event => setValue(event.target.value)} placeholder="Or type your answer" />
        <button className="button primary" disabled={!value.trim()}><Mic size={15} />Send</button>
      </div>
      {inCall && <small>Just answer out loud on the call. Saathi passes your words to the website.</small>}
    </form> : <form onSubmit={submit}>
      <p>{ask.reason}</p>
      {ask.sms && <p className="agent-sms"><MessageSquareText size={13} /><span><b>Demo SMS</b> {ask.sms}</span></p>}
      <div className="answer-row">
        <input autoFocus aria-label={askTitle[ask.kind]} value={value} onChange={event => setValue(event.target.value)} disabled={ask.sent}
          {...(ask.kind === 'phone' ? { type: 'tel', inputMode: 'numeric', autoComplete: 'tel', placeholder: '10-digit mobile number' } : ask.kind === 'otp' ? { inputMode: 'numeric', autoComplete: 'one-time-code', placeholder: 'OTP from your SMS' } : { placeholder: 'Tell Saathi what you did, or type continue' })} />
        <button className="button primary" disabled={!value.trim() || ask.sent}>{ask.sent ? 'Typing it in…' : ask.kind === 'takeover' ? 'Send' : 'Type it in'}</button>
      </div>
      {ask.kind !== 'takeover' && <small>{inCall ? 'Don’t say it aloud. ' : ''}The server types it into the website and masks it in every screenshot, so Gemini never sees it.</small>}
    </form>}
  </div>
}
