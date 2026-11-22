import test from 'node:test'
import assert from 'node:assert/strict'
import { createSession, advance, confirm, decide, cancel, reschedule, slots, slotsFor, samples, sampleFor, presets, detectLanguage, findCorrection, reply, interrupt, turnLatency, syncBookings } from '../src/demo.ts'

function start(request) { return createSession('GS-1024', request, 'English', 'Indiranagar', 100) }
function settle(session) {
  for (let tick = 1; tick <= 5; tick++) session = advance(session, 100 + tick * 500)
  return session
}
test('read-back and explicit confirmation precede a booking, including after a correction', () => {
  const initial = start('My tap is leaking')
  assert.equal(confirm(initial), initial)
  const draft = settle(initial)
  assert.equal(draft.phase, 'review')
  for (const field of [draft.provider, draft.area, draft.slot, '₹350']) assert.ok(draft.captions.at(-1).text.includes(field))
  const booked = confirm(draft)
  assert.equal(booked.phase, 'confirmed')
  assert.equal(confirm(booked), booked)
  assert.equal(reschedule(booked, slots[1]).phase, 'review')
  assert.equal(cancel(booked).phase, 'cancelled')
})
test('every translated sample matches the intended category and expensive quotes need review', () => {
  for (const group of Object.values(samples)) {
    assert.deepEqual(group.map(request => settle(start(request)).category), presets)
    const held = settle(start(group[2]))
    assert.equal(held.phase, 'approval')
    assert.equal(confirm(held), held)
    assert.equal(decide(held, false).phase, 'rejected')
    assert.equal(settle(decide(held, true, [3000, 3500])).phase, 'review')
  }
})
test('restaurant and travel presets in every language get the right details, partner, price and slot', () => {
  const expected = [
    ['Table for 4', 'Malgudi Mess (demo)', 'Today, 8:30 PM', [1400, 2400]],
    ['Indiranagar → Kempegowda Airport', 'Saathi Cabs (demo)', 'In 15 minutes', [740, 920]],
    ['Bengaluru → Chennai · 2 passengers', 'Saathi Rail partner (demo)', 'Tomorrow, 6:00 AM departure', [900, 2500]],
    ['Bengaluru → Delhi · 1 passenger', 'Saathi Air partner (demo)', 'Tomorrow, 6:00 AM departure', [5500, 9000]],
  ]
  for (const [language, group] of Object.entries(samples)) {
    group.slice(4).forEach((request, index) => {
      const draft = settle(start(request))
      assert.equal(draft.phase, 'review', `${language}: ${request}`)
      const [details, provider, slot, price] = expected[index]
      const booking = syncBookings([], confirm(draft, 9000), 9000)[0]
      assert.deepEqual([booking.details, booking.provider, booking.slot, booking.price], [details, provider, slot, price], `${language}: ${request}`)
    })
  }
  const cab = confirm(settle(start(samples.English[5])), 9000)
  assert.match(cab.captions.at(-2).text, /estimated fare ₹740 – ₹920/)
  assert.ok(!cab.captions.at(-2).text.includes('Indiranagar ·'), 'cabs read back the route, not the service area')
  assert.match(syncBookings([], cab, 9000)[0].notices[0].text, /Saathi Cabs \(demo\), Indiranagar → Kempegowda Airport, In 15 minutes\. Estimated fare ₹740–₹920\./)
})
test('restaurant and travel requests ask for missing details, refuse unknown routes, and send big bookings for approval', () => {
  const vague = settle(start('Book a table for tonight'))
  assert.equal(vague.phase, 'clarify')
  assert.match(vague.captions.at(-1).text, /How many people/)
  const answered = settle(reply(vague, '4 people', 9000))
  assert.deepEqual([answered.phase, answered.details.party, answered.slot], ['review', 4, 'Today, 7:30 PM'])
  assert.equal(settle(start('I need a bus ticket')).phase, 'clarify')
  const short = settle(start('Cab to Whitefield'))
  assert.deepEqual([short.details.from, short.details.to], ['Indiranagar', 'Whitefield'])
  const noRoute = settle(start('Bus from Bengaluru to Delhi for 2 passengers'))
  assert.equal(noRoute.phase, 'unavailable')
  assert.match(noRoute.reason, /No demo bus route between Bengaluru and Delhi/)
  const group = settle(start('Table for 10 people tonight'))
  assert.deepEqual([group.phase, group.reason], ['approval', 'Group of 10 needs manager approval'])
  const family = settle(start('Three flight tickets from Bengaluru to Delhi'))
  assert.deepEqual([family.phase, family.price], ['approval', [16500, 27000]])
  assert.equal(settle(decide(family, true)).phase, 'review')
})
test('restaurant and travel bookings reschedule only to their own slots, and cancel without mentioning a visit', () => {
  const booked = confirm(settle(start(samples.Hinglish[5])), 9000)
  assert.equal(reschedule(booked, slots[0]), booked)
  const moved = reschedule(booked, slotsFor('Cab')[2], 9500)
  assert.equal(moved.slot, 'Today, 6:00 PM')
  assert.equal(reply(confirm(settle(start(samples.English[4])), 9000), 'make it tomorrow', 9500).slot, 'Tomorrow, 8:00 PM')
  const cancelled = cancel(booked, 10_000)
  assert.equal(cancelled.captions.at(-1).text, 'Cancelled. Nothing is booked now.')
  assert.match(syncBookings(syncBookings([], booked, 9000), cancelled, 10_000)[0].notices.at(-1).text, /Nothing is booked now/)
})
test('Delhi NCR callers get local pros, restaurants, cabs and routes from Delhi in every language', () => {
  const delhi = (request, area = 'Connaught Place') => settle(createSession('GS-1030', request, 'English', area, 100))
  const expected = [
    ['Plumbing', '', 'Mohit Sharma', [350, 550]],
    ['Restaurant table', 'Table for 4', 'Chandni Dhaba (demo)', [1400, 2400]],
    ['Cab', 'Connaught Place → IGI Airport', 'Saathi Cabs (demo)', [440, 550]],
    ['Train', 'Delhi → Jaipur · 2 passengers', 'Saathi Rail partner (demo)', [600, 2800]],
    ['Flight', 'Delhi → Mumbai · 1 passenger', 'Saathi Air partner (demo)', [3500, 6800]],
  ]
  for (const language of Object.keys(samples)) {
    [0, 4, 5, 6, 7].forEach((index, at) => {
      const request = sampleFor(language, index, 'Connaught Place')
      assert.equal(detectLanguage(request).language, language, request)
      const draft = delhi(request)
      assert.equal(draft.phase, 'review', `${language}: ${request}`)
      const booking = syncBookings([], confirm(draft, 9000), 9000)[0]
      assert.deepEqual([booking.service, booking.details ?? '', booking.provider, booking.price], expected[at], `${language}: ${request}`)
    })
  }
  assert.equal(sampleFor('English', 5, 'Indiranagar'), samples.English[5])
  assert.equal(delhi('I need a bathroom deep clean.', 'Noida').provider, 'Sunita Devi')
  assert.equal(delhi('Book a table for two tonight', 'Gurugram').provider, 'Aravalli Kitchen (demo)')
  const single = delhi('Train ticket to Lucknow for 3 passengers', 'Noida')
  assert.deepEqual([single.details.from, single.details.to, single.price], ['Delhi', 'Lucknow', [1200, 5400]])
  const outside = delhi('Cab from Connaught Place to Whitefield')
  assert.equal(outside.phase, 'clarify', 'Bengaluru places are not served by Delhi NCR cabs')
  assert.match(outside.captions.at(-1).text, /Demo places in Delhi NCR: Connaught Place/)
  assert.equal(delhi('Bus from Delhi to Mumbai for 1 passenger').phase, 'unavailable')
})
test('urgent, unclear, and unavailable requests do not create bookings', () => {
  for (const [request, expected] of [['I smell gas', 'escalated'], ['Something broke', 'clarify'], ['Tap leak outside Bengaluru', 'unavailable']]) {
    const session = settle(start(request))
    assert.equal(session.phase, expected)
    assert.equal(confirm(session), session)
  }
})
test('each utterance gets a detected language, and spoken corrections are captured', () => {
  for (const [language, group] of Object.entries(samples)) for (const text of group) assert.equal(detectLanguage(text).language, language, text)
  const corrected = start('Geyser leak ho raha hai, aaj shaam 6 baje… nahi nahi, 5 baje.')
  assert.equal(corrected.language, 'Hinglish')
  assert.deepEqual(corrected.captions[0].correction, { from: '6', to: '5' })
  assert.equal(corrected.slot, 'Today, 5–6 PM')
  assert.equal(findCorrection('My tap is leaking'), undefined)
})
test('Saathi acknowledges at once, and a reply cut off by the customer is marked interrupted', () => {
  const heard = advance(start('Kitchen ka nal leak ho raha hai.'), 520)
  assert.equal(heard.captions.at(-1).who, 'Saathi')
  assert.equal(turnLatency(heard.captions, heard.captions.length - 1), 420)
  const cut = interrupt(heard)
  assert.equal(cut.captions.at(-1).interrupted, true)
  assert.equal(interrupt(start('My tap is leaking')).captions.at(-1).interrupted, undefined)
})
test('spoken replies confirm, correct, or cancel a draft, and never book without a yes', () => {
  const draft = settle(start('My tap is leaking'))
  assert.equal(reply(draft, 'Haan, confirm karo', 9000).phase, 'confirmed')
  assert.equal(reply(draft, 'ஆமாம்', 9000).phase, 'confirmed')
  const nudged = reply(draft, 'How long will it take?', 9000)
  assert.equal(nudged.phase, 'review')
  assert.equal(nudged.captions.at(-2).text, 'How long will it take?')
  assert.equal(reply(draft, 'nahi nahi, kal subah', 9000).slot, slots[1])
  const retimed = reply(draft, 'nahi, 7 baje', 9000)
  assert.equal(retimed.phase, 'review')
  assert.equal(retimed.slot, 'Today, 7–8 PM')
  assert.equal(reply(draft, 'cancel kar do', 9000).phase, 'cancelled')
  const booked = confirm(draft)
  assert.equal(reply(booked, 'No, my fan also broke', 9000), null)
  assert.equal(reply(booked, 'Booking cancel kar do', 9000).phase, 'cancelled')
  const unclear = settle(start('Something broke'))
  const detailed = reply(unclear, 'the tap is leaking', 9000)
  assert.equal(detailed.phase, 'listening')
  assert.equal(settle(detailed).category, 'Plumbing')
})
test('a repeat request for a recently booked service asks whether it is the same issue', () => {
  const booked = confirm(settle(start('I need a bathroom deep clean.')), 4000)
  const again = createSession('GS-1025', 'Bathroom cleaning chahiye', 'English', 'Indiranagar', 60_000)
  const asked = advance(again, 60_400, [booked, again])
  assert.equal(asked.phase, 'duplicate')
  assert.equal(asked.duplicateOf, booked.id)
  assert.ok(asked.captions.at(-1).text.includes(booked.id))
  const kept = reply(asked, 'Haan, wahi problem hai', 61_000)
  assert.equal(kept.phase, 'merged')
  assert.equal(confirm(kept), kept)
  const separate = reply(asked, 'Nahi, alag problem hai', 61_000)
  assert.equal(separate.phase, 'matching')
  assert.equal(settle(separate).phase, 'review')
  const later = createSession('GS-1026', 'Bathroom cleaning chahiye', 'English', 'Indiranagar', 3 * 3600_000)
  assert.equal(advance(later, 3 * 3600_000 + 400, [booked, later]).phase, 'matching')
})
test('a noisy line re-asks only the unclear detail, and an unclear yes never books', () => {
  const noisy = createSession('GS-1027', 'My tap is leaking, come at 6 pm', 'English', 'Indiranagar', 100, 0.45)
  assert.equal(noisy.captions[0].clarity, 0.45)
  const checking = settle(noisy)
  assert.equal(checking.phase, 'verify')
  assert.ok(checking.captions.at(-1).text.includes('Today, 6–7 PM'))
  assert.equal(confirm(checking), checking)
  const confirmedTime = reply(checking, 'Yes', 9000)
  assert.equal(confirmedTime.phase, 'review')
  assert.ok(confirmedTime.captions.at(-1).text.includes('Ravi Kumar'))
  assert.equal(reply(checking, 'No, 7 pm', 9000).slot, 'Today, 7–8 PM')
  assert.equal(reply(checking, 'haan', 9000, 0.4).phase, 'verify')
  const lost = settle(createSession('GS-1028', 'mumble something', 'English', 'Indiranagar', 100, 0.4))
  assert.equal(lost.phase, 'clarify')
  assert.match(lost.captions.at(-1).text, /noisy/)
  const draft = settle(start('My tap is leaking'))
  assert.equal(reply(draft, 'haan', 9000, 0.4).phase, 'review')
  assert.equal(reply(draft, 'haan', 9000, 0.9).phase, 'confirmed')
})
test('a confirmed booking is written to the ledger once, versioned on change, and the customer is notified each time', () => {
  const draft = settle(start('My tap is leaking'))
  assert.deepEqual(syncBookings([], draft, 9000), [])
  const booked = confirm(draft, 9000)
  assert.ok(booked.trace.some(item => item.tool === 'notify_customer'))
  const ledger = syncBookings([], booked, 9000)
  assert.equal(ledger.length, 1)
  assert.deepEqual([ledger[0].id, ledger[0].status, ledger[0].version, ledger[0].slot, ledger[0].provider], [booked.id, 'Booked', 1, 'Today, 5–6 PM', 'Ravi Kumar'])
  assert.equal(ledger[0].notices.length, 1)
  assert.match(ledger[0].notices[0].text, /GS-1024 confirmed/)
  assert.equal(syncBookings(ledger, booked, 9500), ledger)
  const moved = confirm(reschedule(booked, slots[1], 10_000), 10_500)
  const updated = syncBookings(ledger, moved, 10_500)
  assert.deepEqual([updated.length, updated[0].status, updated[0].version, updated[0].slot], [1, 'Rescheduled', 2, slots[1]])
  assert.match(updated[0].notices.at(-1).text, /rescheduled/i)
  const cancelled = syncBookings(updated, cancel(moved, 11_000), 11_000)
  assert.deepEqual([cancelled[0].status, cancelled[0].version, cancelled[0].notices.length], ['Cancelled', 3, 3])
  assert.equal(syncBookings([], cancel(draft, 11_000), 11_000).length, 0)
})