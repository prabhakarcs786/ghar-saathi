import { useEffect, useState } from 'react'
import type { Booking, Category, Language, Session } from './demo'
import { apiBase, fromBackend, type BackendSession } from './gemini'

interface BackendBooking {
  id: string; service: Category; provider: string; area: Booking['area']; slot: string; price_low: number; price_high: number; language: Language; details: string | null
  status: Booking['status']; version: number; created: number; updated: number; notices: { channel: 'WhatsApp'; to_phone: string; text: string; at: number }[]
}
interface Approval { id: number; session_id: string }
export interface Backend { online: boolean; sessions: Session[]; bookings: Booking[]; approvals: Approval[] }
const offline: Backend = { online: false, sessions: [], bookings: [], approvals: [] }
const keyStore = 'gharsaathi:coordinator-key'

const get = async <T,>(path: string): Promise<T> => {
  const response = await fetch(apiBase + path)
  if (!response.ok) throw new Error(String(response.status))
  return response.json() as Promise<T>
}

// Polls the backend while enabled; stays quietly offline when it is not running.
export function useBackend(enabled: boolean, every = 2000): Backend {
  const [state, setState] = useState<Backend>(offline)
  useEffect(() => {
    if (!enabled) return
    let stopped = false, timer = 0
    const poll = async () => {
      let online = false
      try {
        const [sessions, bookings, approvals] = await Promise.all([get<BackendSession[]>('/api/sessions'), get<BackendBooking[]>('/api/bookings'), get<Approval[]>('/api/approvals')])
        if (stopped) return
        online = true
        setState({
          online: true, approvals, sessions: sessions.map(fromBackend).reverse(),
          bookings: bookings.reverse().map(item => ({ id: item.id, service: item.service, provider: item.provider, area: item.area, slot: item.slot, price: [item.price_low, item.price_high], language: item.language, details: item.details || undefined, status: item.status, version: item.version, created: item.created, updated: item.updated, notices: item.notices.map(note => ({ channel: note.channel, to: note.to_phone, text: note.text, at: note.at })) })),
        })
      } catch { if (!stopped) setState(offline) }
      if (!stopped) timer = window.setTimeout(poll, online ? every : 10_000)
    }
    void poll()
    return () => { stopped = true; clearTimeout(timer) }
  }, [enabled, every])
  return state
}

export const coordinatorKey = { get: () => { try { return sessionStorage.getItem(keyStore) ?? '' } catch { return '' } }, set: (key: string) => { try { sessionStorage.setItem(keyStore, key) } catch { /* Kept for this request only. */ } } }

export class KeyRequired extends Error {}
// Approves or declines a pending estimate on the backend as the coordinator.
export async function decideOnBackend(approval: number, approved: boolean, price?: [number, number]) {
  const key = coordinatorKey.get()
  if (!key) throw new KeyRequired('Enter the coordinator key to decide on live calls.')
  const response = await fetch(`${apiBase}/api/approvals/${approval}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Coordinator-Key': key },
    body: JSON.stringify({ approved, ...(price ? { price_low: price[0], price_high: price[1] } : {}) }),
  })
  if (response.status === 401 || response.status === 503) { coordinatorKey.set(''); throw new KeyRequired(response.status === 401 ? 'That coordinator key was not accepted.' : 'Coordinator actions are disabled on the backend.') }
  if (!response.ok) throw new Error((await response.json().catch(() => ({}))).detail ?? 'The decision could not be saved.')
}
