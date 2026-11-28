// Talks to the GharSaathi helper extension through its content script on this page.
export interface HelperFrame { image: string; url: string }
export const helperProtocol = 'partner-handoff-v2'
export const minimumHelperVersion = '1.3.1'
export const urbanHelperVersion = '1.4.0'
interface Reply { ok: boolean; result?: Record<string, unknown>; error?: string }

let helperId = ''
let version = ''
let legacy = false
let counter = 0
const listeners = new Set<() => void>()
const pending = new Map<number, (reply: Reply) => void>()
let frameHandler: ((frame: HelperFrame) => void) | null = null
let closedHandler: (() => void) | null = null
let privateHandler: (() => void) | null = null

const post = (message: object) => window.postMessage({ source: 'gharsaathi-tab-studio', helperId, ...message }, window.location.origin)
function clearPending() {
  for (const answer of pending.values()) answer({ ok: false, error: 'The partner session has ended.', result: { closed: true } })
  pending.clear()
}

window.addEventListener('message', event => {
  const data = event.data
  if (event.source !== window || event.origin !== window.location.origin || !data) return
  if (data.source === 'gharsaathi-helper' && data.type === 'ready') {
    if (!legacy) { legacy = true; listeners.forEach(listener => listener()) }
    return
  }
  if (data.source !== 'gharsaathi-tab-helper' || typeof data.helperId !== 'string' || !data.helperId || (helperId && data.helperId !== helperId)) return
  switch (data.type) {
    case 'ready': {
      version = String(data.version ?? '')
      if (/^\d+(?:\.\d+){0,3}$/.test(version) && version.localeCompare(minimumHelperVersion, 'en', { numeric: true }) >= 0) helperId = data.helperId
      else { helperId = ''; legacy = true }
      listeners.forEach(listener => listener())
      break
    }
    case 'result': { const resolve = pending.get(data.id); pending.delete(data.id); resolve?.(data as Reply); break }
    case 'frame': frameHandler?.({ image: String(data.image), url: String(data.url ?? '') }); break
    case 'private_required': privateHandler?.(); break
    case 'closed': clearPending(); closedHandler?.(); break
  }
})
window.postMessage({ source: 'gharsaathi-page', type: 'ping' }, window.location.origin)
post({ type: 'ping' })

export const helperReady = () => !!helperId
export const helperVersion = () => helperId ? version : ''
export const helperStatus = () => helperId ? 'ready' : legacy ? 'update' : 'missing'
export const urbanHelperStatus = () => helperId && version.localeCompare(urbanHelperVersion, 'en', { numeric: true }) < 0 ? 'update' : helperStatus()
export function onHelperReady(listener: () => void): () => void { listeners.add(listener); return () => listeners.delete(listener) }
export function onHelperFrame(handler: ((frame: HelperFrame) => void) | null) { frameHandler = handler }
export function onHelperClosed(handler: typeof closedHandler) {
  closedHandler = handler
  return () => { if (closedHandler === handler) closedHandler = null }
}
export function onHelperPrivate(handler: typeof privateHandler) {
  privateHandler = handler
  return () => { if (privateHandler === handler) privateHandler = null }
}
export function focusPartnerTab() { if (helperId) post({ type: 'local', op: 'focus' }) }
export function stopHelperTab() { if (helperId) post({ type: 'local', op: 'stop' }); clearPending() }

// Passes one browser step from the server to the helper and returns the helper's reply in the server's format.
export function relay(command: { id: number; op: string; args?: Record<string, unknown> }, reply: (message: object) => void) {
  const answer = (outcome: Reply) => reply({ type: 'browser_result', id: command.id, ok: outcome.ok, result: outcome.result ?? {}, error: outcome.error })
  if (!helperId) { answer({ ok: false, error: 'Install or update the GharSaathi helper for single-window booking.', result: { closed: true } }); return }
  const local = ++counter
  pending.set(local, answer)
  post({ type: 'command', id: local, op: command.op, args: command.args ?? {} })
}
