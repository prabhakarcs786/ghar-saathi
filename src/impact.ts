import type { Booking, Caption, Session } from './demo'

export interface Measured {
  booked: number; automation: number; humanTouches: number; languages: number; avgReply: number
  caught: { corrections: number; duplicates: number; rechecks: number; emergencies: number }
}
export function measure(sessions: Session[], bookings: Booking[], turnLatency: (captions: Caption[], index: number) => number | undefined): Measured {
  const confirmed = sessions.filter(item => item.trace.some(step => step.tool === 'confirm_booking'))
  const replies = sessions.flatMap(item => item.captions.map((_, index) => turnLatency(item.captions, index) ?? 0)).filter(ms => ms > 0)
  return {
    booked: bookings.filter(item => item.status !== 'Cancelled').length,
    automation: confirmed.length ? confirmed.filter(item => !item.assisted).length / confirmed.length : 0,
    humanTouches: sessions.filter(item => item.assisted).length,
    languages: new Set(sessions.map(item => item.language)).size,
    avgReply: replies.length ? Math.round(replies.reduce((sum, ms) => sum + ms, 0) / replies.length) : 0,
    caught: {
      corrections: sessions.reduce((sum, item) => sum + item.captions.filter(line => line.correction).length, 0),
      duplicates: sessions.filter(item => item.phase === 'merged').length,
      rechecks: sessions.filter(item => item.trace.some(step => step.tool === 'confirm_field' && step.detail.startsWith('Time unclear'))).length,
      emergencies: sessions.filter(item => item.emergency).length,
    },
  }
}

export interface Assumptions {
  bookingsPerDay: number; callMinutes: number; agentHourly: number; aiPerMinute: number
  voiceMinutes: number; automation: number; reviewMinutes: number; buildCost: number
}
// Planning defaults, editable in the UI. aiPerMinute: Gemini 3.8 Live list price ($0.005/min audio in + $0.018/min audio out, checked Nov 2026) at about ₹88/USD.
export const defaults: Assumptions = { bookingsPerDay: 10_000, callMinutes: 7, agentHourly: 220, aiPerMinute: 2, voiceMinutes: 2, automation: 0.85, reviewMinutes: 2, buildCost: 2_500_000 }

export function economics(input: Assumptions) {
  const manualPerBooking = input.callMinutes / 60 * input.agentHourly
  const reviewShare = 1 - input.automation
  const agentPerBooking = input.voiceMinutes * input.aiPerMinute + reviewShare * input.reviewMinutes / 60 * input.agentHourly
  const savingPerBooking = manualPerBooking - agentPerBooking
  const dailySaving = savingPerBooking * input.bookingsPerDay
  return {
    manualPerBooking, agentPerBooking, savingPerBooking,
    annualSaving: dailySaving * 365,
    hoursFreedPerDay: input.bookingsPerDay * (input.callMinutes - reviewShare * input.reviewMinutes) / 60,
    paybackDays: dailySaving > 0 ? input.buildCost / dailySaving : Infinity,
  }
}

export function inr(amount: number) {
  const sign = amount < 0 ? '−' : '', value = Math.abs(amount)
  if (value >= 1e7) return `${sign}₹${Number((value / 1e7).toFixed(2))} Cr`
  if (value >= 1e5) return `${sign}₹${Number((value / 1e5).toFixed(2))} L`
  return `${sign}₹${value.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}
