import { test, expect, type Locator, type Page } from '@playwright/test'

async function brightPixels(page: Page, canvas: Locator) {
  const image = (await canvas.screenshot()).toString('base64')
  return page.evaluate(async encoded => {
    const blob = await (await fetch(`data:image/png;base64,${encoded}`)).blob()
    const bitmap = await createImageBitmap(blob)
    const sample = new OffscreenCanvas(240, 100)
    const context = sample.getContext('2d')!
    context.drawImage(bitmap, 0, 0, 240, 100)
    const pixels = context.getImageData(0, 0, 240, 100).data
    let count = 0, cross = 0
    for (let index = 0; index < pixels.length; index += 4) {
      if (pixels[index + 1] > 115 && pixels[index + 1] > pixels[index] * 1.12) { count++; cross += (index / 4) % 239 }
    }
    bitmap.close()
    return { count, cross }
  }, image)
}

for (const [label, width, height] of [['desktop', 1440, 940], ['mobile', 390, 844]] as const) {
  test(`${label}: waveform is visible and moving, text fits and controls are reachable`, async ({ page }, info) => {
    const errors: string[] = []; page.on('pageerror', error => errors.push(error.message))
    await page.setViewportSize({ width, height }); await page.goto('/#studio')
    await expect(page.getByRole('heading', { name: 'Voice Studio' })).toBeVisible()
    const canvas = page.locator('.waveform canvas')
    await expect(canvas).toBeVisible()
    const first = await brightPixels(page, canvas)
    expect(first.count).toBeGreaterThan(150)
    await expect.poll(async () => (await brightPixels(page, canvas)).cross).not.toBe(first.cross)
    const bounds = await page.evaluate(() => ({
      page: document.documentElement.scrollWidth, viewport: innerWidth,
      textEnd: document.querySelector('.console-intro')!.getBoundingClientRect().bottom,
      artStart: document.querySelector('.signal-stage')!.getBoundingClientRect().top,
    }))
    expect(bounds.page).toBeLessThanOrEqual(bounds.viewport); expect(bounds.artStart).toBeGreaterThanOrEqual(bounds.textEnd - 1)
    await page.screenshot({ path: info.outputPath(`${label}-studio.png`), fullPage: true })
    const typer = page.getByRole('button', { name: 'Type instead' }); await typer.focus(); await page.keyboard.press('Enter')
    await expect(page.getByRole('textbox', { name: 'Your request' })).toBeFocused(); await page.keyboard.press('Escape')
    await expect(typer).toBeFocused()
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
    const still = await brightPixels(page, canvas); expect((await brightPixels(page, canvas)).cross).toBe(still.cross)
    expect(errors).toEqual([])
  })
}

test('customer can review, correct, confirm, reload, and undo a booking', async ({ page }) => {
  await page.goto('/#studio'); await page.getByRole('button', { name: 'Start session' }).click()
  await expect(page.getByRole('button', { name: 'Confirm booking' })).toBeVisible({ timeout: 8000 })
  await page.getByRole('button', { name: 'Change slot' }).click(); await page.getByLabel('Tomorrow, 9–10 AM').check()
  await page.getByRole('button', { name: 'Update draft' }).click(); await page.getByRole('button', { name: 'Confirm booking' }).click()
  await page.reload(); await expect(page.getByText('GS-1043 confirmed', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: /Session transcript/ }).click(); await expect(page.getByRole('button', { name: 'Download transcript' })).toBeVisible()
  await page.getByRole('button', { name: 'Cancel booking' }).click(); await page.getByRole('button', { name: 'Yes, cancel' }).click()
  await expect(page.getByText('No booking scheduled', { exact: true })).toBeVisible()
})

test('a Tamil estimate moves between the customer and operations on a phone', async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 }); await page.goto('/#studio')
  await page.getByRole('combobox', { name: 'Session language' }).selectOption('Tamil')
  await page.getByRole('button', { name: /^AC service/ }).click()
  await expect.poll(() => page.locator('.console').evaluate(element => element.getBoundingClientRect().top)).toBeGreaterThanOrEqual(-1)
  await page.getByRole('button', { name: 'View handoff' }).click()
  await expect(page.getByRole('heading', { name: 'Operations', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Edit estimate for GS-1043' }).click()
  await page.getByLabel('Minimum (₹)').fill('3500'); await page.getByLabel('Maximum (₹)').fill('4000'); await page.getByRole('button', { name: 'Approve estimate' }).click()
  await expect(page.getByRole('row').filter({ hasText: 'GS-1043' })).toContainText('Awaiting confirmation')
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
  await page.setViewportSize({ width: 1440, height: 940 }); await page.screenshot({ path: info.outputPath('operations.png'), fullPage: true })
  await page.getByRole('button', { name: 'Open GS-1043 in Voice Studio' }).click(); await expect(page.locator('.field-value').last()).toHaveText('₹3,500 – ₹4,000')
  await expect(page.getByRole('button', { name: 'Confirm booking' })).toBeVisible()
})

for (const [label, width, height] of [['desktop', 1440, 900], ['mobile', 390, 844]] as const) {
  test(`${label}: landing renders its 3D orb, layered story and calls to action`, async ({ page }, info) => {
    const errors: string[] = []; page.on('pageerror', error => errors.push(error.message))
    await page.setViewportSize({ width, height }); await page.goto('/')
    await expect(page.getByRole('heading', { name: 'Home repairs, booked by voice.' })).toBeVisible()
    const orb = page.locator('.hero .orb canvas')
    await expect(orb).toBeVisible()
    await page.waitForTimeout(1600)
    const first = await brightPixels(page, orb)
    expect(first.count).toBeGreaterThan(150)
    await expect.poll(async () => (await brightPixels(page, orb)).cross).not.toBe(first.cross)
    await page.screenshot({ path: info.outputPath(`${label}-hero.png`) })
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)

    const story = page.locator('#how')
    const top = await story.evaluate(element => element.getBoundingClientRect().top + window.scrollY)
    const span = await story.evaluate(element => (element as HTMLElement).offsetHeight - window.innerHeight)
    await page.evaluate(y => window.scrollTo(0, y), top + span * 0.95)
    await expect(page.getByText('Booking GS-1043')).toBeVisible()
    await page.screenshot({ path: info.outputPath(`${label}-story.png`) })
    await page.evaluate(y => window.scrollTo(0, y), top + span * 0.7)
    await expect(page.getByText('Haan, confirm karo.')).toBeVisible()

    await page.locator('.verticals-section').scrollIntoViewIfNeeded(); await page.waitForTimeout(1200)
    await expect(page.locator('.vertical-card')).toHaveCount(3)
    await page.screenshot({ path: info.outputPath(`${label}-verticals.png`) })
    await page.locator('[aria-labelledby="bento-title"]').scrollIntoViewIfNeeded(); await page.waitForTimeout(1200)
    await page.screenshot({ path: info.outputPath(`${label}-bento.png`) })
    await page.locator('.ops-preview .tilt').scrollIntoViewIfNeeded(); await page.waitForTimeout(1200)
    await page.screenshot({ path: info.outputPath(`${label}-ops-preview.png`) })

    await page.getByRole('button', { name: /Pause motion/ }).click()
    await expect(page.getByRole('button', { name: /Play motion/ })).toHaveAttribute('aria-pressed', 'true')
    await page.getByRole('button', { name: /Play motion/ }).click()
    await page.evaluate(() => window.scrollTo(0, 0))
    await page.getByRole('button', { name: 'Try the Voice Studio' }).click()
    await expect(page.getByRole('heading', { name: 'Voice Studio', level: 1 })).toBeVisible()
    expect(errors).toEqual([])
  })
}

for (const [label, width, height] of [['desktop', 1440, 900], ['mobile', 390, 844]] as const) {
  test(`${label}: the overview answers the four brief questions with figures from the model`, async ({ page }, info) => {
    const errors: string[] = []; page.on('pageerror', error => errors.push(error.message))
    await page.setViewportSize({ width, height }); await page.goto('/')
    const brief = page.getByRole('region', { name: /Four questions/ })
    for (const [id, name] of [['brief-user', /household customer on a phone/], ['brief-friction', /a call and a form/], ['brief-path', /to a ledger write/], ['brief-roi', /Cheaper per booking/]] as const) {
      await page.locator('#' + id).scrollIntoViewIfNeeded(); await page.waitForTimeout(900)
      await expect(brief.getByRole('heading', { name })).toBeVisible()
      await page.screenshot({ path: info.outputPath(`${label}-${id}.png`) })
    }
    const path = page.locator('.viz-path')
    for (const tool of ['classify_issue', 'check_duplicate', 'find_providers', 'get_quote', 'propose_booking', 'confirm_booking → bookings ledger', 'notify_customer']) await expect(path.getByText(tool, { exact: true })).toBeVisible()
    await expect(page.locator('.roi-row.manual b')).toHaveText('₹25.67')
    await expect(page.locator('.roi-row.agent b')).toHaveText('₹5.10')
    const figures = page.locator('.roi-figures strong [aria-hidden="true"]')
    await page.locator('.roi-figures').evaluate(element => element.scrollIntoView({ block: 'center' }))
    await expect(figures).toHaveText(['80%', '12 days'])
    await expect(page.locator('.roi-hero strong')).toHaveText('₹7.51 Cr')
    expect(await page.locator('.roi-hero strong').evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
    await expect(page.locator('.brief-note')).toContainText('not results from real customers')
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    if (width > 900) {
      await page.getByRole('navigation', { name: 'The brief' }).getByRole('link', { name: /Operational friction/ }).click()
      await expect(page.locator('.brief-index a.active')).toContainText('Operational friction')
    }
    await page.getByRole('button', { name: 'Open the live calculator' }).click()
    await expect(page.getByRole('region', { name: 'Impact and unit economics' })).toBeVisible()
    expect(errors).toEqual([])
  })
}

test('exceptions: a duplicate request keeps the existing booking, and a noisy line re-checks only the time', async ({ page }, info) => {
  await page.goto('/#studio')
  await page.getByRole('combobox', { name: 'Session language' }).selectOption('Hinglish')
  await page.getByRole('button', { name: /^Cleaning/ }).click()
  await expect(page.locator('.foot-note')).toHaveText('Possible duplicate of GS-1041')
  await expect(page.locator('.live-caption')).toContainText('Kya yeh wahi problem hai?')
  await page.getByRole('button', { name: 'Same issue' }).click()
  await expect(page.locator('.confirmation-lock')).toHaveText('Existing booking GS-1041 kept')
  await page.getByRole('button', { name: 'New session' }).click()

  await page.getByRole('button', { name: 'Noisy line' }).click()
  await expect(page.locator('.line-chip')).toHaveText('Noisy line · simulated')
  await page.getByRole('button', { name: /^Plumbing/ }).click()
  await expect(page.locator('.foot-note')).toHaveText('Time unclear on a noisy line', { timeout: 8000 })
  await expect(page.locator('.live-caption')).toContainText('Thoda noise tha — kya aapne Today, 5–6 PM bola?')
  await expect(page.getByRole('button', { name: 'Confirm booking' })).toHaveCount(0)
  await page.screenshot({ path: info.outputPath('noisy-verify.png') })
  await page.getByRole('button', { name: 'Yes, that’s right' }).click()
  await page.getByRole('button', { name: 'Confirm booking' }).click()
  await expect(page.locator('.confirmed-line')).toHaveText(/GS-\d+ confirmed/)
  await page.getByRole('button', { name: /Session transcript/ }).click()
  await expect(page.locator('#captions')).toContainText('Heard 45%')
})

test('restaurant and travel: presets show partner-specific booking fields, slots and ledger details', async ({ page }, info) => {
  await page.goto('/#studio')
  await expect(page.locator('.request')).toHaveCount(8)
  await page.getByRole('combobox', { name: 'Session language' }).selectOption('Tanglish')
  await page.getByRole('button', { name: /^Cab/ }).click()
  const field = (name: string) => page.locator('.booking-field').filter({ hasText: name }).locator('dd')
  await expect(page.getByRole('button', { name: 'Confirm booking' })).toBeVisible({ timeout: 8000 })
  await expect(field('Route')).toHaveText('Indiranagar → Kempegowda Airport')
  await expect(field('Operator')).toHaveText('Saathi Cabs (demo)')
  await expect(field('Pickup')).toHaveText('In 15 minutes')
  await expect(field('Estimated fare')).toHaveText('₹740 – ₹920')
  await expect(page.locator('.booking-location')).toHaveCount(0)
  await page.screenshot({ path: info.outputPath('cab-review.png') })
  await page.getByRole('button', { name: 'Change slot' }).click()
  await expect(page.getByRole('radio')).toHaveCount(5)
  await page.getByLabel('Tomorrow, 5:00 AM').check(); await page.getByRole('button', { name: 'Update draft' }).click()
  await page.getByRole('button', { name: 'Confirm booking' }).click()
  await expect(page.locator('h2#agent-title')).toHaveText('You’re booked.')

  await page.getByRole('button', { name: 'New session' }).click()
  await page.getByRole('button', { name: /^Restaurant table/ }).click()
  await page.getByRole('button', { name: 'Confirm booking' }).click({ timeout: 8000 })
  await page.getByRole('link', { name: 'Operations' }).click()
  const row = (id: string) => page.locator('.ledger tbody tr').filter({ hasText: id })
  await expect(row('GS-1043')).toContainText('Indiranagar → Kempegowda Airport')
  await expect(row('GS-1043')).toContainText('Tomorrow, 5:00 AM')
  await expect(row('GS-1044')).toContainText('Table for 4')
  await expect(row('GS-1044')).toContainText('Malgudi Mess (demo)')
  await expect(page.locator('.notice').first()).toContainText('Malgudi Mess (demo), Table for 4, Today, 8:30 PM, Indiranagar. Estimated bill ₹1,400–₹2,400.')
  await page.locator('.ledger').screenshot({ path: info.outputPath('ledger-verticals.png') })
})

test('Delhi NCR: picking a Delhi area switches presets, partners and the city shown on the booking', async ({ page }, info) => {
  await page.goto('/#studio')
  const picker = page.getByRole('combobox', { name: 'Service area for new sessions' })
  await expect(picker.locator('optgroup')).toHaveCount(2)
  await picker.selectOption('Gurugram')
  await expect(page.getByRole('button', { name: /^Cab/ })).toContainText('Connaught Place to the airport')
  await page.getByRole('button', { name: /^Plumbing/ }).click()
  await expect(page.getByRole('button', { name: 'Confirm booking' })).toBeVisible({ timeout: 8000 })
  await expect(page.locator('.booking-field').filter({ hasText: 'Provider' }).locator('dd')).toHaveText('Mohit Sharma')
  await expect(page.locator('.booking-location')).toHaveText('Gurugram, Delhi NCR')
  await page.getByRole('button', { name: 'Confirm booking' }).click()
  await page.getByRole('button', { name: 'New session' }).click()
  await page.getByRole('button', { name: /^Cab/ }).click()
  await expect(page.locator('.booking-field').filter({ hasText: 'Route' }).locator('dd')).toHaveText('Connaught Place → IGI Airport', { timeout: 8000 })
  await expect(page.locator('.booking-field').filter({ hasText: 'Estimated fare' }).locator('dd')).toHaveText('₹440 – ₹550')
  await page.screenshot({ path: info.outputPath('delhi-cab.png') })
})

const catalogue = (saved = false) => [
  { key: 'urbancompany', name: 'Urban Company', kind: 'home', host: 'www.urbancompany.com', real: true, local: true, available: false, saved_login: false },
  { key: 'dineout', name: 'Saathi Dineout (demo)', kind: 'table', host: '127.0.0.1', real: false, local: false, available: true, saved_login: saved },
  { key: 'zomato', name: 'Zomato', kind: 'table', host: 'zomato.com', real: true, local: true, available: false, saved_login: false },
  { key: 'uber', name: 'Uber', kind: 'cab', host: 'm.uber.com', real: true, local: true, available: false, saved_login: false },
]
const pixel = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII='

test('Urban Company home-service requests require the updated helper and send the selected service to the browser', async ({ page }) => {
  const task = 'Show me bathroom cleaning prices in Gurugram.'
  const starts: object[] = []
  await page.route('**/api/agent/sites**', route => route.fulfill({ json: catalogue() }))
  await page.routeWebSocket('**/api/agent', ws => {
    ws.onMessage(message => {
      const data = JSON.parse(String(message))
      if (data.type) return
      starts.push(data)
      ws.send(JSON.stringify({ type: 'opening', site: 'Urban Company', key: 'urbancompany', host: 'www.urbancompany.com', real: true, helper: true, task: data.task }))
    })
  })
  await page.goto('/#studio')
  const browser = page.getByRole('region', { name: /Saathi.s browser/ })
  const announceHelper = (version: string) => page.evaluate(version => window.postMessage({
    source: 'gharsaathi-tab-helper', type: 'ready', version, helperId: 'test-helper',
  }, location.origin), version)
  await announceHelper('1.3.2')
  await expect(browser.getByRole('button', { name: /Uber/ })).toBeEnabled()
  await page.getByRole('button', { name: 'Book a home service' }).click()
  await expect(browser.getByRole('heading', { name: 'Choose a home service website' })).toBeVisible()
  const urban = browser.getByRole('button', { name: /Urban Company/ })
  await expect(urban).toBeDisabled()
  await expect(browser).toContainText('Install version 1.4.0 or newer to use Urban Company')
  await expect(browser.getByRole('button', { name: /Uber/ })).toHaveCount(0)
  await announceHelper('1.4.0')
  await urban.click()
  await browser.getByLabel('Booking request').fill(task)
  await browser.getByRole('button', { name: 'Start booking' }).click()
  await expect.poll(() => starts).toHaveLength(1)
  expect(starts[0]).toMatchObject({ task, site: 'urbancompany', helper_version: '1.4.0', helper: 'partner-handoff-v2' })
  await expect(browser).toContainText('Opening www.urbancompany.com in your Chrome')
})

test('leaving Studio cancels a pending microphone request without sending its booking to a later call', async ({ page }) => {
  const said: string[] = []
  let starts = 0
  const now = Date.now()
  const session = { id: 'GS-9001', language: 'English', area: 'Indiranagar', phase: 'listening', issue: null,
    category: null, provider: null, price_low: null, price_high: null, slot: null, emergency: false, assisted: false,
    reason: null, duplicate_of: null, created: now, updated: now, turns: [], events: [] }
  await page.addInitScript(() => {
    const getMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
    let first = true
    navigator.mediaDevices.getUserMedia = async constraints => {
      const stream = await getMedia(constraints)
      if (first) {
        first = false
        document.documentElement.dataset.firstMic = 'waiting'
        await new Promise<void>(resolve => window.addEventListener('release-first-mic', () => resolve(), { once: true }))
        const [track] = stream.getAudioTracks()
        setTimeout(() => { document.documentElement.dataset.firstMic = track.readyState }, 0)
      }
      return stream
    }
  })
  await page.route('**/api/agent/sites**', route => route.fulfill({ json: catalogue() }))
  await page.routeWebSocket('**/api/live', ws => {
    starts++
    ws.onMessage(message => {
      if (typeof message !== 'string') return
      const data = JSON.parse(message)
      if (!data.type) ws.send(JSON.stringify({ type: 'ready', session }))
      if (data.type === 'text') said.push(data.text)
    })
  })
  await page.goto('/#studio')
  await page.locator('#sbrowser-task').fill('Find a table for two tomorrow')
  await page.getByRole('button', { name: 'Ask Saathi' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-first-mic', 'waiting')
  await page.getByRole('link', { name: 'Operations' }).click()
  await page.getByRole('link', { name: 'Voice Studio' }).click()
  await page.getByRole('button', { name: 'Call Saathi', exact: true }).click()
  await expect(page.getByRole('button', { name: 'End call' })).toBeVisible()
  await page.evaluate(() => window.dispatchEvent(new Event('release-first-mic')))
  await expect(page.locator('html')).toHaveAttribute('data-first-mic', 'ended')
  await expect(page.getByRole('button', { name: 'End call' })).toBeEnabled()
  expect(starts).toBe(1)
  expect(said).toEqual([])
})

for (const split of [false, true]) {
  test(`real booking uses the same session through private handoff and resume (split=${split})`, async ({ page }) => {
    const controls: string[] = []
    let starts = 0, resumes = 0
    await page.addInitScript(() => {
      navigator.mediaDevices.getUserMedia = async () => { throw new Error('A typed request should not open the microphone.') }
      window.addEventListener('message', ({ data }) => {
        if (data.source !== 'gharsaathi-tab-studio') return
        if (data.type === 'ping') window.postMessage({ source: 'gharsaathi-tab-helper', type: 'ready', version: '1.3.1', helperId: 'test-helper' }, location.origin)
        if (data.type === 'local' && data.op === 'focus') document.documentElement.dataset.focusedPartner = 'true'
      })
    })
    await page.route('**/api/agent/sites**', route => route.fulfill({ json: catalogue() }))
    await page.routeWebSocket('**/api/agent', ws => {
      const send = (message: object) => ws.send(JSON.stringify(message))
      const partner = { site: 'Uber', key: 'uber', host: 'm.uber.com', real: true, helper: true }
      ws.onMessage(message => {
        const data = JSON.parse(String(message))
        if (!data.type) {
          starts++
          expect(data).toMatchObject({ site: 'uber', helper: 'partner-handoff-v2' })
          send({ type: 'opening', ...partner, task: data.task })
          send({ type: 'started', ...partner, saved_login: false, split })
          if (!split) send({ type: 'frame', image: pixel, url: 'https://m.uber.com/ride' })
        } else if (data.type === 'pause') {
          controls.push('pause')
          send({ type: 'ask', kind: 'takeover', reason: 'Review your payment in the partner tab.' })
          send({ type: 'status', text: 'Partner tab connected.' })
          send({ type: 'frame', image: pixel, url: 'https://m.uber.com/private' })
        } else if (data.type === 'answer') {
          expect(data).toMatchObject({ kind: 'takeover', value: 'resume' })
          resumes++
          if (resumes === 1) send({ type: 'ask', kind: 'takeover', reason: 'Finish the payment and return to Uber.' })
          else {
            send({ type: 'status', owner: 'agent', text: 'Saathi resumed on Uber.' })
            if (!split) send({ type: 'frame', image: pixel, url: 'https://m.uber.com/trip' })
            send({ type: 'step', action: 'inspect', intent: 'Read the trip summary' })
          }
        } else if (data.type === 'stop') controls.push('stop')
      })
    })
    await page.goto('/#studio')
    if (split) await page.setViewportSize({ width: 700, height: 900 })
    await page.getByRole('button', { name: 'Find a cab' }).click()
    const browser = page.getByRole('region', { name: /Saathi.s browser/ })
    await expect(browser.getByRole('heading', { name: 'Choose a cab website' })).toBeVisible()
    await expect(browser.getByRole('button', { name: /Saathi Dineout/ })).toHaveCount(0)
    await browser.getByRole('button', { name: /Uber/ }).click()
    await browser.getByLabel('Booking request').fill('Find a cab from Indiranagar to Koramangala')
    await browser.getByRole('button', { name: 'Start booking' }).click()
    if (split) {
      await expect(browser.getByRole('heading', { name: 'Uber is open beside Studio' })).toBeVisible()
      await expect(browser.getByRole('img')).toHaveCount(0)
    } else await expect(browser.getByRole('img', { name: /Live view/ })).toBeVisible()
    if (split) await page.evaluate(() => window.postMessage({ source: 'gharsaathi-tab-helper', type: 'private_required', helperId: 'test-helper' }, location.origin))
    else await browser.getByRole('button', { name: 'Take control' }).click()
    const handoff = browser.getByRole('group', { name: 'You have control' })
    await expect(handoff).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await expect(browser.getByRole('img')).toHaveCount(0)
    await expect(browser.locator('.sbrowser-address')).toHaveText('m.uber.com')
    await handoff.getByRole('button', { name: 'Show partner tab' }).click()
    await expect(page.locator('html')).toHaveAttribute('data-focused-partner', 'true')
    await handoff.getByRole('button', { name: 'Resume Saathi' }).click()
    await expect(handoff).toContainText('Finish the payment and return to Uber.')
    await handoff.getByRole('button', { name: 'Resume Saathi' }).click()
    await expect(browser.locator('.agent-log')).toContainText('Read the trip summary')
    await expect(handoff).toHaveCount(0)
    await browser.getByRole('button', { name: 'Stop', exact: true }).click()
    await expect.poll(() => controls).toEqual(['pause', 'stop'])
    expect(starts).toBe(1)
  })
}

test('saathi browser is voice-first: a task starts a Gemini Live call, the agent asks on the call, spoken words steer it, and Stop reaches it', async ({ page }, info) => {
  test.setTimeout(60_000)
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message))
  const now = Date.now()
  const live = { id: 'GS-3101', language: 'English', area: 'Indiranagar', phase: 'listening', issue: null, category: null, provider: null, price_low: null, price_high: null, slot: null,
    emergency: false, assisted: false, reason: null, duplicate_of: null, created: now, updated: now, details: {}, turns: [] as object[], events: [] as object[] }
  const said: string[] = [], controls: string[] = []
  await page.route('**/api/agent/sites**', route => route.fulfill({ json: catalogue(true) }))
  await page.routeWebSocket('**/api/agent', ws => { ws.close(); throw new Error('the typed agent path must not be used') })
  await page.routeWebSocket('**/api/live', ws => {
    const send = (event: object) => ws.send(JSON.stringify(event))
    const agent = (event: object) => send({ type: 'agent', event })
    ws.onMessage(message => {
      if (typeof message !== 'string') return
      const data = JSON.parse(message)
      if (!data.type) { send({ type: 'ready', session: live }); return }
      if (data.type === 'agent_stop') { controls.push('stop'); agent({ type: 'done', summary: 'Stopped. Nothing more was clicked.', stopped: true }); return }
      if (data.type !== 'text') return
      said.push(data.text)
      if (said.length === 1) {
        send({ type: 'tool', name: 'book_on_website', args: { partner: 'dineout', task: data.text }, result: { started: true } })
        agent({ type: 'opening', site: 'Saathi Dineout (demo)', key: 'dineout', host: '127.0.0.1', real: false, task: 'Book a table at Malgudi Mess for 2 tonight at 8' })
        agent({ type: 'started', site: 'Saathi Dineout (demo)', key: 'dineout', host: '127.0.0.1', real: false, saved_login: true, task: 'Book a table at Malgudi Mess for 2 tonight at 8' })
        agent({ type: 'frame', image: pixel, url: 'http://127.0.0.1:8080/partner/dineout/r/malgudi-mess' })
        agent({ type: 'step', action: 'click', intent: 'Open the time slots', x: 400, y: 300 })
        agent({ type: 'ask', kind: 'choice', reason: 'Which slot: 8:00 PM or 8:30 PM?' })
      } else if (said.length === 2) {
        send({ type: 'tool', name: 'tell_website', args: { message: data.text }, result: { ok: true } })
        agent({ type: 'status', text: `You said: ${data.text}` })
      }
    })
  })

  await page.goto('/#studio')
  await expect(page.getByRole('button', { name: 'Simulated' })).toHaveAttribute('aria-pressed', 'true')
  const browser = page.getByRole('region', { name: /Saathi.s browser/ })
  await expect(browser.getByRole('heading', { name: 'Partners Saathi can book on' })).toBeVisible()
  await expect(browser.getByRole('button', { name: /Zomato/ })).toBeDisabled()
  await expect(browser.getByRole('button', { name: /Zomato/ })).toContainText('Needs the helper')
  await page.evaluate(() => window.postMessage({ source: 'gharsaathi-tab-helper', type: 'ready', version: '1.3.0', helperId: 'outdated-helper' }, location.origin))
  await expect(browser.getByRole('button', { name: /Zomato/ })).toContainText('Update helper')
  await expect(browser.getByRole('button', { name: /Zomato/ })).toBeDisabled()
  await expect(browser).toContainText('Install version 1.4.0 or newer')
  await browser.locator('.sbrowser-tile', { hasText: 'Saathi Dineout' }).click()
  await expect(browser.getByRole('button', { name: 'Talk to Saathi' })).toBeVisible()
  await page.locator('#sbrowser-task').fill('Book a table at Malgudi Mess for 2 tonight at 8.')
  await browser.getByRole('button', { name: 'Ask Saathi' }).click()
  await expect(page.getByRole('button', { name: 'Gemini Live' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('button', { name: 'End call' })).toBeVisible({ timeout: 15_000 })
  await expect.poll(() => said[0]).toBe('Book a table at Malgudi Mess for 2 tonight at 8. Use Saathi Dineout.')
  const question = browser.getByRole('alertdialog', { name: 'Saathi is asking you' })
  await expect(question).toContainText('Which slot: 8:00 PM or 8:30 PM?')
  await expect(question).toContainText('answer out loud')
  await page.screenshot({ path: info.outputPath('saathi-browser-voice-question.png'), fullPage: true })
  await question.getByRole('textbox', { name: 'Your answer' }).fill('The 8:30 one, window table')
  await question.getByRole('button', { name: 'Send' }).click()
  await expect.poll(() => said[1]).toBe('The 8:30 one, window table')
  await expect(browser.locator('.agent-log')).toContainText('You said: The 8:30 one, window table')
  await browser.locator('.sbrowser-stop').click()
  await expect(browser.locator('.agent-result.bad')).toContainText('Nothing more was clicked')
  expect(controls).toEqual(['stop'])
  await page.getByRole('button', { name: 'End call' }).click()
  expect(errors).toEqual([])
})

test('saathi browser on a call: Saathi opens the website from the conversation, number and OTP bypass Gemini, and the spoken yes books it', async ({ page }, info) => {
  test.setTimeout(60_000)
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message))
  const now = Date.now()
  const live = { id: 'GS-3001', language: 'Hinglish', area: 'Indiranagar', phase: 'listening', issue: null as string | null, category: null as string | null, provider: null as string | null, price_low: null as number | null, price_high: null as number | null, slot: null as string | null,
    emergency: false, assisted: false, reason: null, duplicate_of: null, created: now, updated: now, details: {}, turns: [] as object[], events: [] as object[] }
  const said: string[] = [], answers: object[] = []
  let start: Record<string, unknown> = {}
  await page.route('**/api/agent/sites**', route => route.fulfill({ json: catalogue() }))
  await page.routeWebSocket('**/api/live', ws => {
    const send = (event: object) => ws.send(JSON.stringify(event))
    const agent = (event: object) => send({ type: 'agent', event })
    ws.onMessage(message => {
      if (typeof message !== 'string') return
      const data = JSON.parse(message)
      if (!data.type) { start = data; send({ type: 'ready', session: live }); return }
      if (data.type === 'agent_answer') {
        answers.push(data)
        if (data.kind === 'phone') { agent({ type: 'status', text: 'Mobile number entered by you' }); agent({ type: 'ask', kind: 'otp', reason: 'Enter the OTP.', sms: 'Saathi Dineout: 482913 is your OTP to sign in. Do not share it.' }) }
        if (data.kind === 'otp') {
          agent({ type: 'status', text: 'OTP entered by you' })
          agent({ type: 'step', action: 'click', intent: 'Open Malgudi Mess', x: 300, y: 420 })
          Object.assign(live, { phase: 'review', category: 'Restaurant table', provider: 'Malgudi Mess', slot: 'Tomorrow, 8:00 PM', details: { party_size: 4 }, price_low: 0, price_high: 0 })
          send({ type: 'session', session: live })
          agent({ type: 'ask', kind: 'confirm', summary: 'Malgudi Mess, Tomorrow 8:00 PM, 4 guests, free booking', booking: { venue: 'Malgudi Mess', when: 'Tomorrow, 8:00 PM', guests: 4 } })
        }
        return
      }
      if (data.type !== 'text') return
      said.push(data.text)
      if (said.length === 1) {
        send({ type: 'caption', who: 'customer', text: data.text, final: true })
        send({ type: 'tool', name: 'offer_partners', args: { kind: 'table' }, result: {} })
        agent({ type: 'choose', kind: 'table', partners: catalogue().filter(item => item.kind === 'table') })
      } else if (said.length === 2) {
        send({ type: 'tool', name: 'book_on_website', args: { partner: 'dineout', task: 'Book a table at Malgudi Mess for 4 people tomorrow at 8 PM' }, result: { started: true } })
        Object.assign(live, { phase: 'matching', category: 'Restaurant table' })
        send({ type: 'session', session: live })
        agent({ type: 'opening', site: 'Saathi Dineout (demo)', key: 'dineout', host: '127.0.0.1', real: false, task: 'Book a table at Malgudi Mess for 4 people tomorrow at 8 PM' })
        agent({ type: 'started', site: 'Saathi Dineout (demo)', key: 'dineout', host: '127.0.0.1', real: false, saved_login: false, task: 'Book a table at Malgudi Mess for 4 people tomorrow at 8 PM' })
        agent({ type: 'frame', image: pixel, url: 'http://127.0.0.1:8080/partner/dineout/login' })
        agent({ type: 'step', action: 'click', intent: 'Click the mobile number field', x: 400, y: 300 })
        agent({ type: 'ask', kind: 'phone', reason: 'Please enter your mobile number to sign in.' })
      } else if (/^yes/i.test(data.text)) {
        send({ type: 'tool', name: 'answer_website', args: { approve: true }, result: { ok: true } })
        agent({ type: 'status', text: 'Approved by you' })
        agent({ type: 'step', action: 'click', intent: 'Click Confirm booking', x: 500, y: 700 })
        agent({ type: 'done', summary: 'Booked. Booking ID SDO-1001.', reference: 'SDO-1001' })
        Object.assign(live, { phase: 'confirmed', events: [{ tool: 'web_booking', detail: 'Booked on Saathi Dineout (demo) · ref SDO-1001', ms: 3, status: 'done', at: now }] })
        send({ type: 'session', session: live })
      }
    })
  })

  await page.goto('/#studio')
  await page.getByRole('combobox', { name: 'Session language' }).selectOption('Hinglish')
  await page.getByRole('button', { name: 'Gemini Live' }).click()
  const browser = page.getByRole('region', { name: /Saathi.s browser/ })
  await expect(browser.getByRole('heading', { name: 'Partners Saathi can book on' })).toBeVisible()
  await expect(browser.locator('blockquote')).toContainText('Malgudi Mess mein kal raat 8 baje 4 logon ka table book karo.')
  await page.locator('#sbrowser-task').fill('Malgudi Mess mein kal raat 8 baje 4 logon ka table book karo.')
  await browser.getByRole('button', { name: 'Ask Saathi' }).click()
  await expect(page.getByRole('button', { name: 'End call' })).toBeVisible({ timeout: 15_000 })
  await expect.poll(() => said[0]).toBe('Malgudi Mess mein kal raat 8 baje 4 logon ka table book karo.')
  expect(start.device).toMatch(/^[A-Za-z0-9-]{16,64}$/)
  await expect(browser.getByRole('heading', { name: 'Which app should Saathi use for your table?' })).toBeVisible()
  await expect(browser.locator('.sbrowser-pill')).toHaveText('Choose a partner')
  await expect(browser.getByRole('button', { name: /Uber/ })).toHaveCount(0)
  await page.screenshot({ path: info.outputPath('saathi-browser-call-choose.png'), fullPage: true })
  await browser.getByRole('button', { name: /Saathi Dineout/ }).click()
  await expect.poll(() => said[1]).toBe('Use Saathi Dineout.')
  await expect(browser.getByRole('img', { name: /Live view/ })).toBeVisible()
  await expect(browser.locator('.sbrowser-address')).toHaveText('127.0.0.1:5173/partner/dineout/login')
  await expect(browser.locator('.sbrowser-pill')).toHaveText('Waiting for you')
  await expect(browser).toContainText('Don’t say it aloud')
  await browser.getByRole('textbox', { name: 'Type your mobile number' }).fill('98765 43210')
  await browser.getByRole('button', { name: 'Type it in' }).click()
  await browser.getByRole('textbox', { name: 'Type the OTP you received' }).fill('482913')
  await browser.getByRole('button', { name: 'Type it in' }).click()
  const approve = browser.getByRole('alertdialog', { name: 'Approve this booking?' })
  await expect(approve).toContainText('Malgudi Mess, Tomorrow 8:00 PM, 4 guests')
  await expect(approve).toContainText('Or just say “haan”')
  await expect(page.locator('.field-value').filter({ hasText: 'Malgudi Mess' })).toBeVisible()
  await page.screenshot({ path: info.outputPath('saathi-browser-call-approve.png'), fullPage: true })
  await approve.getByRole('button', { name: 'Yes, book it' }).click()
  await expect.poll(() => said[2]).toBe('Yes, book it on the website.')
  await expect(browser.locator('.agent-result.ok')).toContainText('Booked · SDO-1001')
  await expect(browser.locator('.agent-result.ok')).toContainText('Confirmed on Saathi Dineout')
  await expect(page.locator('.confirmed-line')).toHaveText('GS-3001 confirmed')
  expect(answers).toEqual([{ type: 'agent_answer', kind: 'phone', value: '98765 43210' }, { type: 'agent_answer', kind: 'otp', value: '482913' }])
  expect(said.join(' ')).not.toMatch(/98765|482913/)
  await page.screenshot({ path: info.outputPath('saathi-browser-call-booked.png'), fullPage: true })
  await page.getByRole('button', { name: 'End call' }).click()
  await expect(page.getByRole('button', { name: 'Call Saathi' })).toBeVisible()
  expect(errors).toEqual([])
})

test('confirmed bookings are written to the ledger, versioned, and the customer is notified', async ({ page }, info) => {
  const ledgerRow = () => page.locator('.ledger tbody tr').filter({ hasText: 'GS-1043' })
  await page.goto('/#studio')
  await page.getByRole('button', { name: 'Start session' }).click()
  await page.getByRole('button', { name: 'Confirm booking' }).click({ timeout: 8000 })
  await expect(page.locator('.foot-note.saved')).toContainText('Saved to bookings ledger')
  await page.getByRole('link', { name: 'Operations' }).click()
  await expect(page.locator('.ledger tbody tr').filter({ hasText: 'GS-1041' })).toContainText('Booked')
  await expect(ledgerRow()).toContainText('Ravi Kumar')
  await expect(ledgerRow()).toContainText('v1')
  await expect(page.locator('.notice').first()).toContainText('Booking GS-1043 confirmed')
  await expect(page.locator('.trace-list')).toContainText('notify_customer')
  await page.screenshot({ path: info.outputPath('ledger.png'), fullPage: true })

  await page.getByRole('button', { name: 'Open GS-1043 in Voice Studio' }).click()
  await page.getByRole('button', { name: 'Reschedule' }).click()
  await page.getByLabel('Tomorrow, 9–10 AM').check()
  await page.getByRole('button', { name: 'Update draft' }).click()
  await page.getByRole('button', { name: 'Confirm booking' }).click()
  await page.getByRole('button', { name: 'Cancel booking' }).click()
  await page.getByRole('button', { name: 'Yes, cancel' }).click()
  await page.getByRole('link', { name: 'Operations' }).click()
  await expect(ledgerRow()).toContainText('Cancelled')
  await expect(ledgerRow()).toContainText('v3')
  await expect(ledgerRow()).toContainText('Tomorrow, 9–10 AM')
  await expect(page.locator('.notice').first()).toContainText('has been cancelled')
  await expect(page.locator('.notice').nth(1)).toContainText('rescheduled to Tomorrow, 9–10 AM')
})

test('impact panel shows measured demo results and estimates that follow editable assumptions', async ({ page }, info) => {
  const stat = (label: string) => page.locator('.impact-stat').filter({ hasText: label }).locator('strong')
  for (const [width, height] of [[1440, 1000], [390, 844]]) {
    await page.setViewportSize({ width, height }); await page.goto('/#operations')
    const panel = page.getByRole('region', { name: 'Impact and unit economics' })
    await expect(panel).toBeVisible()
    await expect(stat('Bookings completed')).toHaveText('1')
    await expect(stat('Fully automated')).toHaveText('100%')
    await expect(stat('Human touches')).toHaveText('1')
    await expect(page.locator('.compare-row.manual b')).toHaveText('₹25.67')
    await expect(page.locator('.compare-row.agent b')).toHaveText('₹5.10')
    await expect(stat('Annual saving')).toHaveText('₹7.51 Cr')
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await panel.scrollIntoViewIfNeeded()
    await page.screenshot({ path: info.outputPath(`impact-${width}.png`) })
  }
  await page.getByRole('slider', { name: /Bookings per day/ }).fill('20000')
  await expect(stat('Annual saving')).toHaveText('₹15.01 Cr')
  await page.getByText('Assumptions', { exact: true }).click()
  await page.getByRole('spinbutton', { name: 'Gemini Live cost per voice minute (₹)' }).fill('100')
  await expect(stat('Payback')).toHaveText('Not reached')
  await page.getByRole('button', { name: 'Reset assumptions' }).click()
  await expect(stat('Annual saving')).toHaveText('₹7.51 Cr')
})

test('live mic: captions as you speak, corrections, echo rejection, talk-over and a spoken yes', async ({ page }, info) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message))
  // Scripted stand-ins for browser speech recognition and synthesis, which need network services and audio.
  await page.addInitScript(() => {
    type Handler = ((event: unknown) => void) | null
    class FakeRecognition { lang = ''; continuous = false; interimResults = false; onresult: Handler = null; onerror: Handler = null; onend: Handler = null
      start() { (window as any).__recognizer = this } abort() {} }
    ;(window as any).SpeechRecognition = FakeRecognition
    ;(window as any).__say = (text: string, final = true) => (window as any).__recognizer.onresult({ resultIndex: 0, results: [{ isFinal: final, 0: { transcript: text } }] })
    const synth = { speaking: false, spoken: [] as string[], speak(utterance: { text: string }) { this.speaking = true; this.spoken.push(utterance.text) }, cancel() { this.speaking = false } }
    Object.defineProperty(window, 'speechSynthesis', { value: synth })
    ;(window as any).SpeechSynthesisUtterance = class { lang = ''; constructor(public text: string) {} }
  })
  await page.goto('/#studio')
  await page.getByRole('button', { name: 'Browser mic' }).click()
  await expect(page.getByRole('button', { name: 'Enable spoken read-back' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Tap to talk' }).click()
  await expect(page.getByRole('button', { name: 'Stop listening' })).toHaveAttribute('aria-pressed', 'true', { timeout: 15_000 })
  await page.evaluate(() => (window as any).__say('Geyser leak ho raha hai', false))
  await expect(page.locator('.interim')).toContainText('Geyser leak ho raha hai')
  await page.evaluate(() => (window as any).__say('Geyser leak ho raha hai, aaj shaam 6 baje, nahi nahi, 5 baje'))
  await expect(page.locator('.reply-chip')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Confirm booking' })).toBeVisible({ timeout: 8000 })
  await expect(page.locator('.field-value').nth(2)).toHaveText('Today, 5–6 PM')

  const spoken = await page.evaluate(() => (window as any).speechSynthesis.spoken.at(-1) as string)
  await page.evaluate(text => (window as any).__say(text), spoken)
  await expect(page.locator('.field-value').nth(2)).toHaveText('Today, 5–6 PM')
  await page.evaluate(() => (window as any).__say('nahi nahi, kal subah', false))
  await page.evaluate(() => (window as any).__say('nahi nahi, kal subah'))
  await expect(page.locator('.field-value').nth(2)).toHaveText('Tomorrow, 9–10 AM')
  await page.evaluate(() => (window as any).__say('Haan, confirm karo'))
  await expect(page.locator('.confirmed-line')).toHaveText(/GS-\d+ confirmed/)

  await page.getByRole('button', { name: /Session transcript/ }).click()
  const transcript = page.locator('#captions')
  await expect(transcript).toContainText('Hinglish ·')
  await expect(transcript).toContainText('Corrected 6 → 5')
  await expect(transcript).toContainText('Interrupted')
  await expect(transcript.locator('.turn-tag.time').first()).toBeVisible()
  await page.screenshot({ path: info.outputPath('live-mic.png'), fullPage: true })
  await page.getByRole('button', { name: 'Simulated' }).click()
  await expect(page.getByRole('button', { name: 'Tap to talk' })).toHaveCount(0)
  expect(errors).toEqual([])
})

test('gemini live: a call is driven by the server, buttons speak for the customer, and operations shows the backend', async ({ page }, info) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message))
  const now = Date.now()
  const base = { language: 'Hinglish', area: 'Indiranagar', issue: null, category: null, provider: null, price_low: null, price_high: null, slot: null, emergency: false, assisted: false, reason: null, duplicate_of: null, created: now, updated: now, turns: [] as object[], events: [] as object[] }
  const live = { ...base, id: 'GS-2001', phase: 'listening' }
  const held = { ...base, id: 'GS-2002', language: 'Tamil', phase: 'approval', category: 'AC service', provider: 'Arun Prakash', price_low: 4500, price_high: 6000, assisted: true, reason: 'Estimate exceeds ₹3,000', events: [{ tool: 'get_quote', detail: '₹4,500 – ₹6,000 · approval required', ms: 3, status: 'hold', at: now }] }
  const state = { sessions: [held] as object[], bookings: [] as object[], approvals: [{ id: 7, session_id: 'GS-2002' }] }
  const said: string[] = [], decisions: { key: string | null; body: unknown }[] = []
  let audioFrames = 0
  await page.routeWebSocket('**/api/live', ws => {
    const send = (event: object) => ws.send(JSON.stringify(event))
    ws.onMessage(message => {
      if (typeof message !== 'string') { audioFrames++; return }
      const data = JSON.parse(message)
      if (!data.type) { send({ type: 'ready', session: live }); return }
      if (data.type !== 'text') return
      said.push(data.text)
      if (said.length === 1) {
        send({ type: 'caption', who: 'customer', text: data.text, final: true })
        for (const name of ['classify_issue', 'check_duplicate', 'find_providers', 'get_quote', 'propose_booking']) send({ type: 'tool', name, args: {}, result: {} })
        Object.assign(live, { phase: 'review', issue: 'Geyser leak', category: 'Plumbing', provider: 'Ravi Kumar', price_low: 350, price_high: 550, slot: 'Today, 5–6 PM',
          turns: [{ who: 'customer', text: data.text, clarity: 1, at: now, latency_ms: null }, { who: 'agent', text: 'Ravi Kumar, aaj 5 se 6 baje, ₹350 se ₹550. Confirm kar doon?', clarity: 1, at: now + 900, latency_ms: 812 }],
          events: ['classify_issue', 'check_duplicate', 'find_providers', 'get_quote', 'propose_booking'].map((tool, index) => ({ tool, detail: tool === 'propose_booking' ? 'Draft v1 ready for read-back · Today, 5–6 PM' : 'ok', ms: 2, status: 'done', at: now + index })) })
        send({ type: 'latency', ms: 812 }); ws.send(Buffer.alloc(4800)); send({ type: 'session', session: live }); send({ type: 'turn_complete' })
      } else if (/confirm/i.test(data.text)) {
        Object.assign(live, { phase: 'confirmed', turns: [...live.turns, { who: 'customer', text: data.text, clarity: 1, at: now + 2000, latency_ms: null }, { who: 'agent', text: 'Ho gaya, booking pakki hai.', clarity: 1, at: now + 2500, latency_ms: 430 }], events: [...live.events, { tool: 'confirm_booking', detail: 'Booking GS-2001 confirmed', ms: 3, status: 'done', at: now + 2400 }] })
        state.sessions = [live, held]
        state.bookings = [{ id: 'GS-2001', service: 'Plumbing', provider: 'Ravi Kumar', area: 'Indiranagar', slot: 'Today, 5–6 PM', price_low: 350, price_high: 550, language: 'Hinglish', status: 'Booked', version: 1, created: now + 2400, updated: now + 2400, notices: [{ channel: 'WhatsApp', to_phone: '+91 98•••• 4210', text: 'GharSaathi: Booking GS-2001 confirmed. Ravi Kumar, Today, 5–6 PM, Indiranagar.', at: now + 2400 }] }]
        send({ type: 'session', session: live }); send({ type: 'turn_complete' })
      }
    })
  })
  await page.route('**/api/sessions', route => route.fulfill({ json: state.sessions }))
  await page.route('**/api/bookings', route => route.fulfill({ json: state.bookings }))
  await page.route('**/api/approvals', route => route.fulfill({ json: state.approvals }))
  await page.route('**/api/approvals/7', route => {
    decisions.push({ key: route.request().headers()['x-coordinator-key'] ?? null, body: route.request().postDataJSON() })
    if (decisions.length === 1) return route.fulfill({ status: 401, json: { detail: 'Invalid coordinator key.' } })
    state.approvals = []; Object.assign(held, { phase: 'drafting', assisted: true }); return route.fulfill({ json: held })
  })

  await page.goto('/#studio')
  await page.getByRole('combobox', { name: 'Session language' }).selectOption('Hinglish')
  await page.getByRole('button', { name: 'Gemini Live' }).click()
  await expect(page.locator('.gemini-note')).toContainText('checked by the server')
  await expect(page.getByRole('button', { name: 'Call Saathi' })).toBeVisible()
  await expect(page.getByRole('button', { name: /read-back/ })).toHaveCount(0)
  await page.getByRole('button', { name: /^Plumbing/ }).click()
  await expect(page.getByRole('button', { name: 'End call' })).toBeVisible({ timeout: 15_000 })
  await expect.poll(() => said[0]).toBe('Geyser leak ho raha hai, aaj shaam 6 baje… nahi nahi, 5 baje.')
  await expect(page.locator('.session-chip')).toHaveText('GS-2001')
  await expect(page.locator('.field-value').nth(1)).toHaveText('Ravi Kumar')
  await expect(page.locator('.field-value').nth(3)).toHaveText('₹350 – ₹550')
  await expect(page.locator('.reply-chip')).toHaveText('812 ms')
  await page.waitForTimeout(1200)
  await expect(page.locator('.mode-light')).toContainText('Awaiting confirmation')
  await page.screenshot({ path: info.outputPath('gemini-review.png'), fullPage: true })

  await page.getByRole('button', { name: 'Confirm booking' }).click()
  await expect.poll(() => said[1]).toBe('Yes, please confirm the booking.')
  await expect(page.locator('.confirmed-line')).toHaveText('GS-2001 confirmed')
  expect(audioFrames).toBeGreaterThan(0)
  await page.getByRole('button', { name: 'End call' }).click()
  await expect(page.getByRole('button', { name: 'Call Saathi' })).toBeVisible()

  await page.getByRole('link', { name: 'Operations' }).click()
  await expect(page.locator('.demo-badge')).toHaveText('Live backend + demo data')
  await expect(page.locator('.ledger tbody tr').filter({ hasText: 'GS-2001' })).toContainText('Ravi Kumar')
  await expect(page.locator('.ledger tbody tr').filter({ hasText: 'GS-1041' })).toContainText('Booked')
  await expect(page.locator('.notice').first()).toContainText('Booking GS-2001 confirmed')
  const queued = page.locator('.queue-item').filter({ hasText: 'GS-2002' })
  await queued.getByRole('button', { name: 'Approve' }).click()
  await expect(page.getByRole('heading', { name: 'Coordinator key' })).toBeVisible()
  await page.getByRole('textbox', { name: 'Coordinator key' }).fill('wrong-key'); await page.getByRole('button', { name: 'Save and continue' }).click()
  await expect(page.getByRole('heading', { name: 'Coordinator key' })).toBeVisible()
  await page.getByRole('textbox', { name: 'Coordinator key' }).fill('test-key'); await page.getByRole('button', { name: 'Save and continue' }).click()
  await expect(page.locator('.toast')).toContainText('GS-2002: estimate approved')
  expect(decisions.map(item => item.key)).toEqual(['wrong-key', 'test-key'])
  expect(decisions[1].body).toEqual({ approved: true })
  await expect(queued).toHaveCount(0)
  await page.screenshot({ path: info.outputPath('gemini-operations.png'), fullPage: true })
  expect(errors).toEqual([])
})
