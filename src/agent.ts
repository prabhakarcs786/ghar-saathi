import { apiBase, socketUrl } from './gemini'
import { helperProtocol, helperReady, helperVersion, onHelperClosed, onHelperPrivate, relay, stopHelperTab } from './helper'

export type PartnerKind = 'table' | 'cab' | 'bus' | 'home'
export interface AgentSite { key: string; name: string; kind: PartnerKind; host: string; real: boolean; local: boolean; available: boolean; saved_login: boolean; profile?: boolean }
export interface Partner { key: string; name: string; host: string; real: boolean }
export type AskKind = 'phone' | 'otp' | 'choice' | 'confirm' | 'check' | 'takeover'
export interface AgentAsk { kind: AskKind; reason?: string; summary?: string; sms?: string; sent?: boolean }
export type AgentEvent =
  | { type: 'choose'; kind: PartnerKind; partners: AgentSite[] }
  | ({ type: 'opening'; site: string; task?: string; helper?: boolean; split?: boolean } & Partner)
  | ({ type: 'started'; site: string; saved_login: boolean; task?: string; helper?: boolean; split?: boolean } & Partial<Partner>)
  | { type: 'frame'; image: string; url: string }
  | { type: 'step'; action: string; intent: string; x?: number; y?: number }
  | { type: 'status'; text: string; owner?: 'agent' }
  | { type: 'blocked'; text: string }
  | ({ type: 'ask' } & AgentAsk)
  | { type: 'done'; summary: string; stopped?: boolean; reference?: string | null }
  | { type: 'error'; message: string }
export interface AgentRun { answer: (kind: AskKind, value: string) => void; pause: () => void; stop: () => void }

// What Saathi's browser window shows, fed by a Gemini Live call or by a typed task.
export interface WebLine { id: number; tone: 'step' | 'status' | 'blocked' | 'ask' | 'done' | 'error'; text: string }
export interface WebView {
  state: 'idle' | 'running' | 'done' | 'failed'; via: 'call' | 'typed'; site?: string; task?: string; savedLogin?: boolean; partner?: Partner; helper?: boolean
  choices?: { kind: PartnerKind; partners: AgentSite[] }
  split?: boolean
  frame?: { image: string; url: string }; cursor?: { x: number; y: number; action: string; id: number }
  ask: AgentAsk | null; result?: { ok: boolean; text: string; reference?: string }; lines: WebLine[]; next: number
}
export const idleWeb: WebView = { state: 'idle', via: 'typed', ask: null, lines: [], next: 0 }
export function beginWeb(via: WebView['via'], task?: string): WebView { return { ...idleWeb, state: 'running', via, task } }
const log = (view: WebView, tone: WebLine['tone'], text: string): WebView => ({ ...view, lines: [...view.lines.slice(-40), { id: view.next, tone, text }], next: view.next + 1 })
export function webStep(view: WebView, event: AgentEvent, via: WebView['via']): WebView {
  const privateTab = view.helper && view.ask?.kind === 'takeover'
  if (event.type === 'frame' && (view.state !== 'running' || view.split || privateTab)) return view
  if (privateTab && (event.type === 'step' || (event.type === 'ask' && event.kind !== 'takeover'))) return view
  if (event.type === 'choose') return { ...view, choices: { kind: event.kind, partners: event.partners } }
  const continuing = view.state === 'running' && view.via === via && !(event.type === 'opening' && view.partner)
  const begins = event.type === 'opening' || event.type === 'started' || view.state === 'idle' || view.via !== via
  const current = continuing ? view : begins ? beginWeb(via) : view
  switch (event.type) {
    case 'opening': return log({ ...current, choices: undefined, helper: !!event.helper, split: event.split, site: event.site, task: event.task ?? current.task, partner: { key: event.key, name: event.site, host: event.host, real: event.real } }, 'status', event.helper ? `Opening ${event.host} in your Chrome…` : `Opening ${event.host}…`)
    case 'started': return log({ ...current, choices: undefined, helper: event.helper ?? current.helper, split: event.split ?? current.split, site: event.site, savedLogin: event.saved_login, task: event.task ?? current.task, partner: current.partner ?? (event.key ? { key: event.key, name: event.site, host: event.host ?? '', real: !!event.real } : undefined) }, 'status', event.saved_login ? `Opened ${event.site} · signed in from last time` : `Opened ${event.site}`)
    case 'frame': return { ...current, frame: { image: event.image, url: event.url } }
    case 'step': return log({ ...current, ask: current.ask?.kind === 'confirm' || current.ask?.kind === 'check' ? current.ask : null, cursor: event.x !== undefined && event.y !== undefined ? { x: event.x, y: event.y, action: event.action, id: current.next } : current.cursor }, 'step', event.intent)
    case 'status': return log({ ...current, ask: privateTab && event.owner !== 'agent' ? current.ask : null }, 'status', event.text)
    case 'blocked': return log(current, 'blocked', `Guard rail: ${event.text}`)
    case 'ask': return log({ ...current, ...(event.kind === 'takeover' && current.helper ? { frame: undefined, cursor: undefined } : {}), ask: { kind: event.kind, reason: event.reason, summary: event.summary, sms: event.sms } }, 'ask', event.summary ?? event.reason ?? event.kind)
    case 'done': return log({ ...current, state: event.stopped ? 'failed' : 'done', ask: null, cursor: undefined, result: { ok: !event.stopped, text: event.summary, reference: event.reference ?? undefined } }, event.stopped ? 'error' : 'done', event.summary)
    case 'error': return log({ ...current, state: 'failed', ask: null, cursor: undefined, result: { ok: false, text: event.message } }, 'error', event.message)
  }
}
// The agent's browser runs on the server; show the partner site's public address instead of the server's loopback one.
export function publicUrl(url: string): string {
  try {
    const parsed = new URL(url)
    if (['127.0.0.1', 'localhost', '0.0.0.0'].includes(parsed.hostname)) {
      const base = new URL(apiBase || location.href, location.href)
      return `${base.host}${parsed.pathname}${parsed.search}`
    }
    return `${parsed.host}${parsed.pathname}${parsed.search}`
  } catch { return url }
}

const deviceKey = 'gharsaathi:device'
// Identifies this browser so a partner sign-in can be reused on the next run; it is not a login by itself.
export function deviceId(): string {
  try {
    const saved = localStorage.getItem(deviceKey)
    if (saved) return saved
    const fresh = crypto.randomUUID()
    localStorage.setItem(deviceKey, fresh)
    return fresh
  } catch { return crypto.randomUUID() }
}

export async function agentSites(): Promise<AgentSite[]> {
  const response = await fetch(`${apiBase}/api/agent/sites?device=${encodeURIComponent(deviceId())}`)
  if (!response.ok) throw new Error(String(response.status))
  return response.json() as Promise<AgentSite[]>
}

export async function forgetSignIn(site: string): Promise<void> {
  await fetch(`${apiBase}/api/agent/forget`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ device: deviceId(), site }) })
}

export function runAgent(task: string, site: string, area: string, onEvent: (event: AgentEvent) => void): AgentRun {
  const socket = new WebSocket(socketUrl('/api/agent'))
  let finished = false
  let partnerActive = false
  const send = (data: object) => { if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(data)) }
  const pause = () => { if (partnerActive && !finished) send({ type: 'pause' }) }
  const unsubscribePrivate = onHelperPrivate(pause)
  const unsubscribe = onHelperClosed(() => {
    if (!partnerActive || finished) return
    partnerActive = false
    stop('The partner tab closed. Saathi stopped using the website.')
  })
  function finish(event: AgentEvent) {
    if (finished) return
    finished = true
    unsubscribe()
    unsubscribePrivate()
    if (partnerActive) stopHelperTab()
    partnerActive = false
    onEvent(event)
  }
  function stop(summary: string) {
    if (finished) return
    send({ type: 'stop' })
    finish({ type: 'done', summary, stopped: true })
    socket.close()
  }
  socket.onopen = () => { if (!finished) send({ task, site, area, device: deviceId(), helper: helperReady() ? helperProtocol : false, helper_version: helperVersion() }) }
  socket.onmessage = message => {
    const event = JSON.parse(String(message.data))
    if (event.type === 'browser') {
      // The server releases its page context after emitting the terminal event.
      if (!partnerActive) send({ type: 'browser_result', id: event.id, ok: event.op === 'release', result: { closed: true } })
      else relay(event, send)
      return
    }
    if (finished) return
    if (event.type === 'opening') partnerActive = !!event.helper
    if (event.type === 'done' || event.type === 'error') { finish(event); return }
    onEvent(event)
  }
  socket.onclose = () => finish({ type: 'error', message: 'The connection to the browser agent was lost.' })
  return {
    answer: (kind, value) => send({ type: 'answer', kind, value }),
    pause,
    stop: () => stop('Stopped. Nothing more was clicked.'),
  }
}
