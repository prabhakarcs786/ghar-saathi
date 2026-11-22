import test from 'node:test'
import assert from 'node:assert/strict'
import { advance, cancel, confirm, createSession, reply, syncBookings, turnLatency } from '../src/demo.ts'
import { defaults, economics, inr, measure } from '../src/impact.ts'

function settle(session, others = []) {
  for (let tick = 1; tick <= 5; tick++) session = advance(session, session.start + tick * 500, others)
  return session
}
test('measures completed bookings, automation, human touches, languages, reply time and caught issues from sessions', () => {
  const plain = confirm(settle(createSession('GS-1', 'Geyser leak ho raha hai, aaj shaam 6 baje… nahi nahi, 5 baje.', 'English', 'Indiranagar', 0)), 9000)
  const assisted = createSession('GS-2', 'My AC needs a new compressor.', 'English', 'Indiranagar', 10_000)
  const approved = { ...settle(assisted), phase: 'review' }
  const second = confirm(approved, 19_000)
  const again = settle(createSession('GS-3', 'Bathroom cleaning chahiye', 'English', 'Indiranagar', 20_000))
  const cleaned = confirm(settle(createSession('GS-0', 'I need a bathroom deep clean.', 'English', 'Indiranagar', 1)), 2000)
  const merged = reply(advance(createSession('GS-4', 'Bathroom cleaning chahiye', 'English', 'Indiranagar', 30_000), 30_400, [cleaned]), 'haan wahi hai', 31_000)
  const noisy = settle(createSession('GS-5', 'Tap leaking, come at 6 pm', 'English', 'Indiranagar', 40_000, 0.45))
  const gas = settle(createSession('GS-6', 'I smell gas', 'English', 'Indiranagar', 50_000))
  const sessions = [plain, second, again, cleaned, merged, noisy, gas]
  const ledger = [plain, second, cleaned].reduce((list, item) => syncBookings(list, item, item.ended), [])
  const result = measure(sessions, syncBookings(ledger, cancel(cleaned, 60_000), 60_000), turnLatency)
  assert.equal(result.booked, 2)
  assert.equal(result.automation, 2 / 3)
  assert.equal(result.humanTouches, 2)
  assert.equal(result.languages, 2)
  assert.ok(result.avgReply > 0)
  assert.deepEqual(result.caught, { corrections: 1, duplicates: 1, rechecks: 1, emergencies: 1 })
  assert.equal(measure([], [], turnLatency).automation, 0)
})
test('unit economics compare call-centre and agent cost per booking, and scale to savings, hours and payback', () => {
  const result = economics(defaults)
  assert.equal(Math.round(result.manualPerBooking * 100), Math.round(7 / 60 * 220 * 100))
  assert.equal(Math.round(result.agentPerBooking * 100), Math.round((2 * 2 + 0.15 * 2 / 60 * 220) * 100))
  assert.ok(result.savingPerBooking > 0)
  assert.equal(Math.round(result.annualSaving), Math.round(result.savingPerBooking * 10_000 * 365))
  assert.equal(Math.round(result.hoursFreedPerDay), Math.round(10_000 * (7 - 0.15 * 2) / 60))
  assert.equal(Math.round(result.paybackDays), Math.round(2_500_000 / (result.savingPerBooking * 10_000)))
  assert.equal(economics({ ...defaults, aiPerMinute: 100 }).paybackDays, Infinity)
  assert.deepEqual([inr(25.666), inr(205_700), inr(75_080_500), inr(2_500_000)], ['₹25.67', '₹2.06 L', '₹7.51 Cr', '₹25 L'])
})
