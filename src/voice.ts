import type { Language } from './demo'

// Browser speech recognition is the interim voice source until the Gemini Live backend is connected.
interface RecognitionResult { isFinal: boolean; 0: { transcript: string; confidence?: number } }
interface RecognitionEvent { resultIndex: number; results: ArrayLike<RecognitionResult> }
interface Recognition {
  lang: string; continuous: boolean; interimResults: boolean
  onresult: ((event: RecognitionEvent) => void) | null
  onerror: ((event: { error: string }) => void) | null
  onend: (() => void) | null
  start(): void; abort(): void
}
type RecognitionConstructor = new () => Recognition
const recognitionClass = () => {
  const scope = window as unknown as { SpeechRecognition?: RecognitionConstructor; webkitSpeechRecognition?: RecognitionConstructor }
  return scope.SpeechRecognition ?? scope.webkitSpeechRecognition
}
export const voiceSupported = () => typeof window !== 'undefined' && !!recognitionClass() && !!navigator.mediaDevices?.getUserMedia
export const speechLocale: Record<Language, string> = { English: 'en-IN', Hindi: 'hi-IN', Hinglish: 'hi-IN', Tamil: 'ta-IN', Tanglish: 'ta-IN' }

export interface VoiceHandlers {
  onInterim: (text: string) => void
  onFinal: (text: string, clarity: number) => void
  onNoise: (level: number) => void
  onError: (message: string) => void
}
const words = (text: string) => text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean)
// Speaker output can leak into the mic; treat mostly-repeated words as Saathi's own echo.
export function echoOf(heard: string, spoken: string) {
  const said = new Set(words(spoken)), list = words(heard)
  return list.length > 0 && list.filter(word => said.has(word)).length / list.length >= 0.6
}
const errors: Record<string, string> = {
  'not-allowed': 'Microphone access was blocked. Allow it in your browser settings to talk to Saathi.',
  'service-not-allowed': 'Speech recognition is not allowed in this browser.',
  'audio-capture': 'No microphone was found.',
  network: 'The browser speech service could not be reached.',
}

export async function listen(language: Language, handlers: VoiceHandlers): Promise<() => void> {
  const Speech = recognitionClass()
  if (!Speech || !navigator.mediaDevices?.getUserMedia) throw new Error('Live mic needs a browser with speech recognition, such as Chrome, Edge or Safari.')
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } })
  const context = new AudioContext()
  const analyser = context.createAnalyser()
  analyser.fftSize = 512
  context.createMediaStreamSource(stream).connect(analyser)
  const samples = new Float32Array(analyser.fftSize)
  const root = document.documentElement
  let frame = 0, stopped = false, floor = 0, reported = 0
  const meter = () => {
    analyser.getFloatTimeDomainData(samples)
    let sum = 0
    for (const sample of samples) sum += sample * sample
    const level = Math.min(1, Math.sqrt(sum / samples.length) * 6)
    root.style.setProperty('--mic-level', level.toFixed(3))
    // The quietest recent level approximates background noise between words.
    floor = level < floor ? level : floor * 0.995 + level * 0.005
    const now = performance.now()
    if (now - reported > 500) { reported = now; handlers.onNoise(floor) }
    frame = requestAnimationFrame(meter)
  }
  meter()

  const recognition = new Speech()
  recognition.lang = speechLocale[language]
  recognition.continuous = true
  recognition.interimResults = true
  recognition.onresult = event => {
    let interim = ''
    for (let index = event.resultIndex; index < event.results.length; index++) {
      const result = event.results[index]
      const text = result[0].transcript.trim()
      if (result.isFinal) {
        // Some browsers report 0 when they have no confidence score; treat that as unknown rather than unheard.
        const score = result[0].confidence || 0.9
        if (text) handlers.onFinal(text, Math.round(score * (floor > 0.15 ? 0.75 : 1) * 100) / 100)
      } else interim += `${text} `
    }
    handlers.onInterim(interim.trim())
  }
  recognition.onerror = event => {
    if (event.error === 'no-speech' || event.error === 'aborted') return
    if (event.error in errors) stopped = true
    handlers.onError(errors[event.error] ?? `Speech recognition stopped (${event.error}).`)
  }
  // Recognition ends on its own after silence; keep listening until the user stops.
  recognition.onend = () => { if (!stopped) { try { recognition.start() } catch { /* Already restarting. */ } } }
  recognition.start()

  return () => {
    stopped = true
    recognition.abort()
    cancelAnimationFrame(frame)
    stream.getTracks().forEach(track => track.stop())
    void context.close()
    root.style.setProperty('--mic-level', '0')
  }
}
