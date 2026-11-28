import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from 'react'
import { AlertTriangle, Check, CheckCircle2, Globe, Info, KeyRound, LockKeyhole, LogOut, MessageSquareText, Mic, MonitorSmartphone, MousePointer2, PlugZap, ShieldAlert, ShieldCheck, Square, X } from 'lucide-react'
import { agentSites, forgetSignIn, publicUrl, type AgentAsk, type AgentSite, type AskKind, type Partner, type PartnerKind, type WebView } from './agent'
import { regionOf, type Area, type Language } from './demo'
import { apiBase } from './gemini'
import { helperStatus, onHelperReady, takeOverTab } from './helper'

const brand: Record<string, string> = { dineout: '#0f766e', zomato: '#e23744', swiggy: '#fc8019', uber: '#111111', ola: '#9aa80a', redbus: '#d84e55', gharsaathi: '#10b981' }
const kindName: Record<PartnerKind, string> = { table: 'table', cab: 'cab', bus: 'bus' }
const delhi = (area: Area) => regionOf(area) === 'Delhi NCR'
const spokenTable: Record<Language, (place: string) => string> = {
  English: place => `Book a table at ${place} for 4 people tomorrow at 8 PM.`,
  Hinglish: place => `${place} mein kal raat 8 baje 4 logon ka table book karo.`,
  Hindi: place => `${place} में कल रात 8 बजे 4 लोगों की टेबल बुक करो।`,
  Tamil: place => `${place}-ல நாளை இரவு 8 மணிக்கு 4 பேருக்கு டேபிள் புக் பண்ணுங்க.`,
  Tanglish: place => `${place} la naalai night 8 manikku 4 perukku table book pannunga.`,
}
function example(kind: PartnerKind, language: Language, area: Area): string {
  if (kind === 'cab') return delhi(area) ? 'Book a cab from Connaught Place to Saket now.' : 'Book a cab from Indiranagar to Koramangala now.'
  if (kind === 'bus') return delhi(area) ? 'Book one bus seat from Delhi to Jaipur tomorrow night.' : 'Book one bus seat from Bengaluru to Chennai tomorrow night.'
  return spokenTable[language](delhi(area) ? 'Chandni Dhaba' : 'Malgudi Mess')
}
const askTitle: Record<AskKind, string> = {
  phone: 'Type your mobile number', otp: 'Type the OTP you received', choice: 'Saathi is asking you', confirm: 'Approve this booking?', check: 'Allow this step?', takeover: 'Saathi needs your help',
}

interface Props {
  view: WebView; area: Area; language: Language; starting: boolean; inCall: boolean
  onStart: (task: string, site?: AgentSite) => void; onPick: (site: AgentSite) => void; onAnswer: (kind: AskKind, value: string) => void; onStop: () => void
}

export function SaathiBrowser({ view, area, language, starting, inCall, onStart, onPick, onAnswer, onStop }: Props) {
  const [sites, setSites] = useState<AgentSite[]>([])
  const [offline, setOffline] = useState(false)
  const [selected, setSelected] = useState('')
  const [task, setTask] = useState('')
  const helper = useSyncExternalStore(onHelperReady, helperStatus)
  const shell = useRef<HTMLElement>(null)
  // Real partners refuse cloud browsers, so on the published site they run in the customer's Chrome through the helper.
  const usable = (site: AgentSite) => site.real ? helper === 'ready' : site.available || site.key === 'gharsaathi'
  const running = view.state === 'running'
  const byCall = view.via === 'call'
  const tiles = view.choices?.partners ?? sites
  const showTiles = !running && (!!view.choices || !view.frame)
  const chosen = sites.find(item => item.key === selected)
  const sample = example(chosen?.kind ?? 'table', language, area)
  const latest = [...view.lines].reverse().find(line => line.tone === 'step' || line.tone === 'status')

  const refresh = () => agentSites().then(list => { setSites(list); setOffline(false) }).catch(() => setOffline(true))
  useEffect(() => { void refresh() }, [view.state])
  // Saathi's question about partners, or a run it starts, brings its browser into view.
  useEffect(() => {
    if ((running && byCall) || view.choices) shell.current?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }, [running, byCall, view.choices])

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
  const pill = running ? (view.ask ? 'Waiting for you' : 'Live') : view.choices ? 'Choose a partner' : view.state === 'done' ? (view.result?.reference ? 'Booked' : 'Finished') : view.state === 'failed' ? 'Stopped' : 'Ready'
  const address = showTiles ? null : view.frame ? publicUrl(view.frame.url) : view.partner ? view.partner.host : null

  return <section ref={shell} className={'sbrowser panel ' + view.state + (view.choices ? ' choosing' : '')} aria-labelledby="sbrowser-title">
    <div className="sbrowser-head">
      <span className="section-glyph"><Globe size={17} /></span>
      <div>
        <h2 id="sbrowser-title">Saathi’s browser</h2>
        <p>Ask for a table, a cab or a bus. Nothing is booked until you approve.</p>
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
              <h3>{view.choices ? `Which app should Saathi use for your ${kindName[view.choices.kind]}?` : 'Partners Saathi can book on'}</h3>
              {view.choices && <p className="sbrowser-hint">{inCall ? 'Say its name on the call, or tap it.' : 'Tap one, or say its name.'}</p>}
              <div className="sbrowser-tiles" role="list" aria-label="Partner websites">
                {tiles.map(site => {
                  const ok = usable(site)
                  const tag = !ok ? (helper === 'update' ? 'Update helper' : 'Needs the helper') : site.key === 'gharsaathi' ? 'Demo partners' : !site.real ? 'Demo site' : 'In your Chrome'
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
              {helper === 'update' && <div className="sbrowser-install">
                <strong><PlugZap size={15} />Update the GharSaathi helper</strong>
                <p>Your installed version opens a separate window. Update once to use real partners in this window.</p>
                <ol>
                  <li><a href={`${apiBase}/api/helper.zip`} download>Download the helper</a> again and unzip it over the old folder.</li>
                  <li>Open <code>chrome://extensions</code> and press the reload button on GharSaathi helper, then reload this page.</li>
                </ol>
              </div>}
              {helper === 'missing' && tiles.some(site => site.real) && <details className="sbrowser-install">
                <summary>Connect real partners in Chrome</summary>
                <ol>
                  <li><a href={`${apiBase}/api/helper.zip`} download>Download the helper</a> and unzip it.</li>
                  <li>Open <code>chrome://extensions</code>, turn on Developer mode and choose <b>Load unpacked</b>, then pick the unzipped folder.</li>
                  <li>Reload this page.</li>
                </ol>
              </details>}
              {!view.choices && <blockquote>Say: “{sample}”</blockquote>}
            </>}
          </div> : <div className="sbrowser-page">
            {view.frame ? <img src={view.frame.image} alt={running ? 'Live view of the partner website Saathi is using' : 'Last view of the partner website'} />
              : <div className="sbrowser-blank"><Globe size={30} /><p>{running ? `Opening ${view.partner?.host ?? 'the partner website'}…` : 'Idle'}</p></div>}
            {running && view.cursor && <span key={view.cursor.id} className="sbrowser-cursor" style={{ left: `${view.cursor.x / 10}%`, top: `${view.cursor.y / 10}%` }} aria-hidden="true"><MousePointer2 size={20} /><i /></span>}
          </div>}
          {running && view.ask && <AskCard ask={view.ask} inCall={byCall} partner={view.partner} helper={!!view.helper} onAnswer={onAnswer} />}
        </div>
        <div className="sbrowser-status" aria-live="polite">{running ? (latest?.text ?? 'Starting…') : view.choices ? 'Waiting for your choice' : view.result ? view.result.text : 'Idle'}</div>
      </div>

      <div className="sbrowser-side">
        {running && view.helper && view.partner && <p className="sbrowser-local"><MonitorSmartphone size={15} /><span>{view.partner.name} is in a background tab.{view.ask?.kind !== 'takeover' && <button className="text-action" onClick={takeOverTab}>Take over and stop Saathi</button>}</span></p>}
        {view.result && !running && <div className={'agent-result ' + (view.result.reference ? 'ok' : view.result.ok ? 'info' : 'bad')} role="status">
          {view.result.reference ? <CheckCircle2 size={18} /> : view.result.ok ? <Info size={18} /> : <AlertTriangle size={18} />}
          <span>{view.result.ok && view.result.reference ? <><b>Booked · {view.result.reference}</b> {byCall ? 'Saved to your bookings with a WhatsApp confirmation.' : ''}</> : view.result.text}</span>
        </div>}
        {!running && !offline && <form className="sbrowser-task" onSubmit={start}>
          <label htmlFor="sbrowser-task">{inCall ? 'Or type it into the call' : 'Booking request (optional)'}{chosen && ` · ${chosen.name}`}</label>
          <div className="answer-row">
            <input id="sbrowser-task" value={task} onChange={event => setTask(event.target.value)} maxLength={300} placeholder={inCall ? sample : 'Optional: type what to book, or just say it'} />
            <button className="button primary" disabled={starting || (!!chosen && !usable(chosen)) || (inCall && !task.trim())}><Mic size={15} />{starting ? 'Connecting…' : inCall ? 'Send' : task.trim() ? 'Ask Saathi' : 'Talk to Saathi'}</button>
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

function AskCard({ ask, inCall, partner, helper, onAnswer }: { ask: AgentAsk; inCall: boolean; partner?: Partner; helper: boolean; onAnswer: (kind: AskKind, value: string) => void }) {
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
      <small>Just answer out loud on the call. Saathi passes your words to the website.</small>
    </form> : ask.kind === 'takeover' && helper ? <><p>{ask.reason}</p><button className="button primary" onClick={takeOverTab}>Take over and stop Saathi</button></> : <form onSubmit={submit}>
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
