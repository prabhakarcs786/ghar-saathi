import { detectLanguage, findCorrection, type Area, type Caption, type Language, type Phase, type Session } from './demo'
import { deviceId, type AgentEvent, type AskKind } from './agent'
import { helperProtocol, helperReady, helperVersion, onHelperClosed, onHelperPrivate, relay, stopHelperTab } from './helper'

// Server-side session as returned by the GharSaathi backend.
export interface BackendSession {
  id: string; language: string; area: string; phase: string; issue: string | null; category: string | null; provider: string | null
  price_low: number | null; price_high: number | null; slot: string | null; emergency: boolean; assisted: boolean; reason: string | null
  duplicate_of: string | null; created: number; updated: number
  details?: { party_size?: number; from_place?: string; to_place?: string; passengers?: number }
  turns: { who: 'customer' | 'agent'; text: string; clarity: number; at: number; latency_ms: number | null }[]
  events: { tool: string; detail: string; ms: number; status: string; at: number }[]
}
const closed = ['confirmed', 'cancelled', 'rejected', 'merged', 'escalated']
export function fromBackend(item: BackendSession): Session {
  const captions: Caption[] = item.turns.map(turn => {
    if (turn.who === 'agent') return { who: 'Saathi', text: turn.text, at: turn.at, ms: turn.latency_ms ?? undefined }
    const heard = detectLanguage(turn.text)
    return { who: 'You', text: turn.text, at: turn.at, lang: heard.language, confidence: heard.confidence, clarity: turn.clarity < 1 ? turn.clarity : undefined, correction: findCorrection(turn.text) }
  })
  return {
    id: item.id, language: item.language as Language, area: item.area as Area, request: item.issue ?? captions.find(line => line.who === 'You')?.text ?? '',
    start: item.created, phase: (item.phase === 'classified' ? 'matching' : item.phase) as Phase, category: (item.category ?? undefined) as Session['category'],
    provider: item.provider ?? undefined, price: item.price_low !== null && item.price_high !== null ? [item.price_low, item.price_high] : undefined,
    slot: item.slot ?? '', ended: closed.includes(item.phase) ? item.updated : undefined, assisted: item.assisted, emergency: item.emergency,
    reason: item.reason ?? undefined, duplicateOf: item.duplicate_of ?? undefined, captions, source: 'gemini',
    details: item.details && { party: item.details.party_size, from: item.details.from_place, to: item.details.to_place, passengers: item.details.passengers },
    latency: captions.filter(line => line.ms !== undefined).at(-1)?.ms,
    trace: item.events.map(event => ({ at: event.at, tool: event.tool, detail: event.detail, ms: event.ms, status: event.status === 'done' ? 'done' : 'hold' })),
  }
}

export const apiBase = (import.meta.env.VITE_API_BASE as string | undefined) ?? ''
export const socketUrl = (path = '/api/live') => {
  const base = apiBase ? new URL(apiBase, location.href) : new URL(location.href)
  return `${base.protocol === 'https:' ? 'wss' : 'ws'}://${base.host}${path}`
}

export interface LiveHandlers {
  onReady: (session: BackendSession) => void
  onSession: (session: BackendSession) => void
  onCaption: (who: 'customer' | 'agent', text: string, final: boolean) => void
  onSpeaking: (speaking: boolean) => void
  onNoise: (level: number) => void
  onStall: () => void
  onError: (message: string) => void
  onClose: () => void
  onAgent: (event: AgentEvent) => void
}
export interface LiveCall { say: (text: string) => void; stop: () => void; agentAnswer: (kind: AskKind, value: string) => void; agentPause: () => void; agentStop: () => void }

const INPUT_RATE = 16000, OUTPUT_RATE = 24000, BATCH = 1600, STALL_MS = 12000, END_OF_SPEECH_MS = 700
const tapSource = `class Tap extends AudioWorkletProcessor { process(inputs) { const channel = inputs[0][0]; if (channel) this.port.postMessage(channel.slice(0)); return true } } registerProcessor('gs-tap', Tap)`

async function openAudio(signal: AbortSignal) {
  signal.throwIfAborted()
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } })
  let input: AudioContext | undefined, output: AudioContext | undefined
  function close() {
    stream.getTracks().forEach(track => track.stop())
    for (const context of [input, output]) {
      if (context && context.state !== 'closed') void context.close().catch(() => {})
    }
  }
  signal.addEventListener('abort', close, { once: true })
  try {
    signal.throwIfAborted()
    input = new AudioContext()
    output = new AudioContext({ sampleRate: OUTPUT_RATE })
    const moduleUrl = URL.createObjectURL(new Blob([tapSource], { type: 'text/javascript' }))
    try { await input.audioWorklet.addModule(moduleUrl) } finally { URL.revokeObjectURL(moduleUrl) }
    signal.throwIfAborted()
    const tap = new AudioWorkletNode(input, 'gs-tap')
    const mute = input.createGain()
    mute.gain.value = 0
    input.createMediaStreamSource(stream).connect(tap).connect(mute).connect(input.destination)
    return { stream, input, output, tap, close }
  } catch (error) { close(); throw error }
  finally { signal.removeEventListener('abort', close) }
}

// Open the socket after audio is ready so a server event always has an initialized call.
export async function call(language: Language, area: Area, handlers: LiveHandlers, signal: AbortSignal): Promise<LiveCall> {
  const { stream, input, output, tap, close } = await openAudio(signal)
  let socket: WebSocket
  try {
    signal.throwIfAborted()
    socket = new WebSocket(socketUrl())
  } catch (error) { close(); throw error }
  socket.binaryType = 'arraybuffer'
  const root = document.documentElement
  let ended = false, ready = false, stall = 0, floor = 0, loud = 0, heardSpeech = false, reported = 0, playAt = 0
  const playing = new Set<AudioBufferSourceNode>()
  let partnerActive = false
  let privateStep = false
  const muteForHandoff = (muted: boolean) => {
    privateStep = muted
    for (const track of stream.getAudioTracks()) track.enabled = !muted
    if (muted) { clearTimeout(stall); root.style.setProperty('--mic-level', '0') }
  }
  const stopPartner = () => {
    if (partnerActive) stopHelperTab()
    partnerActive = false
  }

  const stop = () => {
    if (ended) return
    ended = true
    unsubscribeClosed()
    unsubscribePrivate()
    signal.removeEventListener('abort', stop)
    stopPartner()
    clearTimeout(stall)
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'stop' }))
    socket.close()
    close()
    root.style.setProperty('--mic-level', '0')
    handlers.onClose()
  }
  const watch = () => { clearTimeout(stall); stall = window.setTimeout(() => { if (!ended) handlers.onStall() }, STALL_MS) }
  const heardBack = () => clearTimeout(stall)
  const send = (data: string | ArrayBuffer) => { if (socket.readyState === WebSocket.OPEN) socket.send(data) }
  const unsubscribeClosed = onHelperClosed(() => {
    if (!partnerActive) return
    partnerActive = false
    send(JSON.stringify({ type: 'agent_stop' }))
  })
  const unsubscribePrivate = onHelperPrivate(() => {
    if (!partnerActive) return
    muteForHandoff(true)
    send(JSON.stringify({ type: 'agent_pause' }))
  })
  signal.addEventListener('abort', stop, { once: true })

  const flush = () => { for (const source of playing) { try { source.stop() } catch { /* Already stopped. */ } } playing.clear(); playAt = 0; handlers.onSpeaking(false) }
  const play = (bytes: ArrayBuffer) => {
    const pcm = new Int16Array(bytes, 0, Math.floor(bytes.byteLength / 2))
    if (!pcm.length) return
    const buffer = output.createBuffer(1, pcm.length, OUTPUT_RATE)
    const channel = buffer.getChannelData(0)
    for (let index = 0; index < pcm.length; index++) channel[index] = pcm[index] / 32768
    const source = output.createBufferSource()
    source.buffer = buffer
    source.connect(output.destination)
    playAt = Math.max(playAt, output.currentTime + 0.04)
    source.start(playAt)
    playAt += buffer.duration
    playing.add(source)
    source.onended = () => { playing.delete(source); if (!playing.size) handlers.onSpeaking(false) }
    handlers.onSpeaking(true)
  }

  socket.onopen = () => socket.send(JSON.stringify({ language, area, device: deviceId(), helper: helperReady() ? helperProtocol : false, helper_version: helperVersion() }))
  socket.onerror = () => { if (!ended) { handlers.onError(ready ? 'The connection to Saathi was lost.' : 'Could not reach the GharSaathi backend. Start it with uvicorn on port 8010, then try again.'); stop() } }
  socket.onclose = () => { if (!ended) stop() }
  socket.onmessage = message => {
    if (ended) return
    if (message.data instanceof ArrayBuffer) { heardBack(); play(message.data); return }
    const event = JSON.parse(message.data as string)
    switch (event.type) {
      case 'ready': ready = true; handlers.onReady(event.session); break
      case 'session': handlers.onSession(event.session); break
      case 'caption': if (event.who === 'agent') heardBack(); handlers.onCaption(event.who, event.text, event.final); break
      case 'tool': heardBack(); break
      case 'agent': {
        const update = event.event as AgentEvent
        if (update.type === 'opening') partnerActive = !!update.helper
        if (partnerActive && update.type === 'ask' && update.kind === 'takeover') muteForHandoff(true)
        if (privateStep && update.type === 'status' && update.owner === 'agent') muteForHandoff(false)
        handlers.onAgent(update)
        if (privateStep && (update.type === 'done' || update.type === 'error')) stop()
        break
      }
      case 'browser':
        if (event.op !== 'release' && !partnerActive) send(JSON.stringify({ type: 'browser_result', id: event.id, ok: false, result: { closed: true }, error: 'The partner session has ended.' }))
        else {
          if (event.op === 'pause') muteForHandoff(true)
          if (event.op === 'release') partnerActive = false
          relay(event, reply => send(JSON.stringify(reply)))
        }
        break
      case 'interrupted': flush(); break
      case 'error': handlers.onError(event.message); stop(); break
    }
  }

  // Microphone: downsample to 16 kHz 16-bit PCM in 100 ms frames.
  const ratio = input.sampleRate / INPUT_RATE
  let carry = new Float32Array(0)
  const batch = new Int16Array(BATCH)
  let filled = 0
  tap.port.onmessage = ({ data }: MessageEvent<Float32Array>) => {
    if (ended) return
    if (privateStep) { filled = 0; carry = new Float32Array(0); heardSpeech = false; return }
    let energy = 0
    for (const sample of data) energy += sample * sample
    const level = Math.min(1, Math.sqrt(energy / data.length) * 6)
    root.style.setProperty('--mic-level', level.toFixed(3))
    // The quietest recent level approximates background noise between words.
    floor = level < floor ? level : floor * 0.995 + level * 0.005
    const now = performance.now()
    if (level > Math.max(0.06, floor * 3)) { loud = now; heardSpeech = true }
    else if (heardSpeech && now - loud > END_OF_SPEECH_MS) { heardSpeech = false; send(JSON.stringify({ type: 'end' })); watch() }
    if (now - reported > 1000) { reported = now; handlers.onNoise(floor); send(JSON.stringify({ type: 'noise', level: floor })) }
    if (!ready) return
    const joined = new Float32Array(carry.length + data.length)
    joined.set(carry); joined.set(data, carry.length)
    const count = Math.floor(joined.length / ratio)
    for (let index = 0; index < count; index++) {
      const from = Math.floor(index * ratio), to = Math.max(from + 1, Math.floor((index + 1) * ratio))
      let sum = 0
      for (let at = from; at < to; at++) sum += joined[at]
      batch[filled++] = Math.max(-32768, Math.min(32767, Math.round((sum / (to - from)) * 32767)))
      if (filled === BATCH) { send(batch.slice().buffer); filled = 0 }
    }
    carry = joined.slice(Math.floor(count * ratio))
  }

  return {
    say: text => { const clean = text.trim().slice(0, 500); if (clean) { send(JSON.stringify({ type: 'text', text: clean })); watch() } },
    stop,
    // Typed on screen and handed straight to the website; the server never passes it to Gemini.
    agentAnswer: (kind, value) => send(JSON.stringify({ type: 'agent_answer', kind, value: value.slice(0, 200) })),
    agentPause: () => send(JSON.stringify({ type: 'agent_pause' })),
    agentStop: () => { send(JSON.stringify({ type: 'agent_stop' })); stopPartner() },
  }
}
