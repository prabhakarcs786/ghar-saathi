import { apiBase, socketUrl } from './gemini'
import { helperReady, relay } from './helper'

export type PartnerKind = 'table' | 'cab' | 'bus'
export interface AgentSite { key: string; name: string; kind: PartnerKind; host: string; real: boolean; local: boolean; available: boolean; saved_login: boolean; profile?: boolean }
export interface Partner { key: string; name: string; host: string; real: boolean }
export type AskKind = 'phone' | 'otp' | 'choice' | 'confirm' | 'check' | 'takeover'
export interface AgentAsk { kind: AskKind; reason?: string; summary?: string; sms?: string; sent?: boolean }
export type AgentEvent =
  | { type: 'choose'; kind: PartnerKind; partners: AgentSite[] }
  | ({ type: 'opening'; site: string; task?: string; helper?: boolean } & Partner)
  | ({ type: 'started'; site: string; saved_login: boolean; task?: string; helper?: boolean } & Partial<Partner>)
  | { type: 'frame'; image: string; url: string }
  | { type: 'step'; action: string; intent: string; x?: number; y?: number }
  | { type: 'status' | 'blocked'; text: string }
  | ({ type: 'ask' } & AgentAsk)
  | { type: 'done'; summary: string; stopped?: boolean; reference?: string | null }
  | { type: 'error'; message: string }
export interface AgentRun { answer: (kind: AskKind, value: string) => void; stop: () => void }

// What Saathi's browser window shows, fed by a Gemini Live call or by a typed task.
export interface WebLine { id: number; tone: 'step' | 'status' | 'blocked' | 'ask' | 'done' | 'error'; text: string }
export interface WebView {
  state: 'idle' | 'running' | 'done' | 'failed'; via: 'call' | 'typed'; site?: string; task?: string; savedLogin?: boolean; partner?: Partner; helper?: boolean
  choices?: { kind: PartnerKind; partners: AgentSite[] }
  frame?: { image: string; url: string }; cursor?: { x: number; y: number; action: string; id: number }
  ask: AgentAsk | null; result?: { ok: boolean; text: string; reference?: string }; lines: WebLine[]; next: number
}
export const idleWeb: WebView = { state: 'idle', via: 'typed', ask: null, lines: [], next: 0 }
export function beginWeb(via: WebView['via'], task?: string): WebView { return { ...idleWeb, state: 'running', via, task } }
const log = (view: WebView, tone: WebLine['tone'], text: string): WebView => ({ ...view, lines: [...view.lines.slice(-40), { id: view.next, tone, text }], next: view.next + 1 })
export function webStep(view: WebView, event: AgentEvent, via: WebView['via']): WebView {
  if (event.type === 'frame' && view.state !== 'running') return view
  if (event.type === 'choose') return { ...view, choices: { kind: event.kind, partners: event.partners } }
  const continuing = view.state === 'running' && view.via === via && !(event.type === 'opening' && view.partner)
  const begins = event.type === 'opening' || event.type === 'started' || view.state === 'idle' || view.via !== via
  const current = continuing ? view : begins ? beginWeb(via) : view
  switch (event.type) {
    case 'opening': return log({ ...current, choices: undefined, helper: !!event.helper, site: event.site, task: event.task ?? current.task, partner: { key: event.key, name: event.site, host: event.host, real: event.real } }, 'status', event.helper ? `Opening ${event.host} in your Chrome…` : `Opening ${event.host}…`)
    case 'started': return log({ ...current, choices: undefined, site: event.site, savedLogin: event.saved_login, task: event.task ?? current.task, partner: current.partner ?? (event.key ? { key: event.key, name: event.site, host: event.host ?? '', real: !!event.real } : undefined) }, 'status', event.saved_login ? `Opened ${event.site} · signed in from last time` : `Opened ${event.site}`)
    case 'frame': return { ...current, frame: { image: event.image, url: event.url } }
    case 'step': return log({ ...current, ask: current.ask?.kind === 'confirm' || current.ask?.kind === 'check' ? current.ask : null, cursor: event.x !== undefined && event.y !== undefined ? { x: event.x, y: event.y, action: event.action, id: current.next } : current.cursor }, 'step', event.intent)
    case 'status': return log({ ...current, ask: null }, 'status', event.text)
    case 'blocked': return log(current, 'blocked', `Guard rail: ${event.text}`)
    case 'ask': return log({ ...current, ask: { kind: event.kind, reason: event.reason, summary: event.summary, sms: event.sms } }, 'ask', event.summary ?? event.reason ?? event.kind)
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
  const send = (data: object) => { if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(data)) }
  socket.onopen = () => send({ task, site, area, device: deviceId(), helper: helperReady() })
  socket.onmessage = message => {
    const event = JSON.parse(String(message.data))
    if (event.type === 'browser') { relay(event, send); return }
    if (event.type === 'done' || event.type === 'error') finished = true
    onEvent(event)
  }
  socket.onclose = () => { if (!finished) onEvent({ type: 'error', message: 'The connection to the browser agent was lost.' }) }
  return {
    answer: (kind, value) => send({ type: 'answer', kind, value }),
    stop: () => { send({ type: 'stop' }); if (finished) socket.close() },
  }
}
