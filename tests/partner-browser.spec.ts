import { chromium, expect, test, type Page } from '@playwright/test'
import { resolve } from 'node:path'

// Exercise the shipped content script and service worker against browser pages.
// Both HTTPS partner and payment responses are fulfilled locally.
async function helper(page: Page, op: string, args: Record<string, unknown> = {}) {
  return page.evaluate(({ op, args }) => new Promise<{ ok: boolean; error?: string; result: Record<string, unknown> }>((done, reject) => {
    const id = Math.random()
    const timer = setTimeout(() => { window.removeEventListener('message', receive); reject(new Error(`Helper timed out on ${op}`)) }, 15000)
    function receive(event: MessageEvent) {
      const data = event.data
      if (event.source !== window || data?.source !== 'gharsaathi-tab-helper') return
      if (data.type === 'ready') window.postMessage({ source: 'gharsaathi-tab-studio', type: 'command', helperId: data.helperId, id, op, args }, location.origin)
      if (data.type === 'result' && data.id === id) {
        clearTimeout(timer)
        window.removeEventListener('message', receive)
        done(data)
      }
    }
    window.addEventListener('message', receive)
    window.postMessage({ source: 'gharsaathi-tab-studio', type: 'ping' }, location.origin)
  }), { op, args })
}

async function launchHelper(displayScale = 1) {
  const extension = resolve('extension')
  return chromium.launchPersistentContext('', {
    channel: 'chromium', headless: true, deviceScaleFactor: displayScale, ignoreDefaultArgs: ['--disable-extensions'],
    args: [`--force-device-scale-factor=${displayScale}`, `--disable-extensions-except=${extension}`, `--load-extension=${extension}`,
      '--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost'],
  })
}

test('Urban Company opens its catalogue, hides the header address, and hands precise address entry to the customer', async () => {
  const context = await launchHelper()
  try {
    const studio = context.pages()[0]
    await studio.route('http://127.0.0.1:5173/**', route => route.fulfill({ contentType: 'text/html', body: '<h1>Studio</h1>' }))
    await studio.goto('http://127.0.0.1:5173/')
    const url = 'https://www.urbancompany.com/delhi-ncr-plumbers'
    await context.route(url, route => route.fulfill({ contentType: 'text/html', body: `
      <div data-key="locationSearch"><div tabindex="0"><p>Fixture home address</p></div></div>
      <button data-testid="header-address" aria-label="Exact header address"><p>Alternate header address</p></button>
      <label>Search in Plumber<input type="search"></label>
      <a href="/delhi-ncr-plumbers-sector-51?test=private#top">Sector 51 area page</a>
      <div data-key="categoryCartSummary"><div tabindex="0" id="cart-summary"><svg><path></path></svg></div></div>
      <button id="cart-icon"><span aria-label="Shopping basket"></span></button><a href="/checkout/cart?session=private">Continue</a>
      <h1>Plumber</h1><button>Tap repair</button>` }))
    expect((await helper(studio, 'open', { url, site: 'urbancompany' })).ok).toBe(true)
    const partner = context.pages().find(page => page !== studio)!
    await partner.goto(url)
    await partner.getByLabel('Search in Plumber').fill('Tap repair')
    const catalogue = await helper(studio, 'text')
    expect(catalogue.ok, catalogue.error).toBe(true)
    expect(catalogue.result.text).toContain('Tap repair')
    expect(catalogue.result.text).not.toContain('Fixture home address')
    expect(catalogue.result.text).not.toContain('Alternate header address')
    await expect(partner.getByText('Fixture home address')).toBeHidden()
    await partner.getByRole('link', { name: 'Sector 51 area page' }).focus()
    const probe = () => helper(studio, 'probe', { x: null, y: null, final: 'pay' }).then(reply => reply.result.info)
    expect(await probe()).toMatchObject({ linkPath: '/delhi-ncr-plumbers-sector-51', cartControl: false })
    for (const selector of ['#cart-summary', '#cart-icon', 'a[href^="/checkout/cart"]']) {
      await partner.locator(selector).focus()
      expect(await probe()).toMatchObject({ cartControl: true })
    }
    await partner.getByRole('button', { name: 'Exact header address' }).focus()
    expect((await helper(studio, 'probe', { x: null, y: null, final: 'pay' })).result.info).toMatchObject({ text: 'Location', locationField: true, addressPicker: true })
    expect((await helper(studio, 'shot')).ok).toBe(true)
    expect((await helper(studio, 'key', { combo: 'Enter' })).result.privateRequired).toBe(true)
    expect((await helper(studio, 'resume')).ok).toBe(true)

    // Public city searches on UC suggest specific buildings. An already-open picker is a private step.
    await partner.evaluate(() => document.body.insertAdjacentHTML('beforeend', `
      <div id="picker"><input placeholder="Search for your location/society/apartment" value="Gurugram">
      <div data-key="searchResultsCard"><button>Gurugram University</button></div></div>`))
    await partner.getByRole('button', { name: 'Gurugram University' }).focus()
    expect((await helper(studio, 'text')).result.privateRequired).toBe(true)
    expect((await helper(studio, 'key', { combo: 'Enter' })).ok).toBe(false)
    expect((await helper(studio, 'resume')).ok).toBe(false)
    await partner.locator('#picker').evaluate(picker => picker.remove())
    expect((await helper(studio, 'resume')).ok).toBe(true)

    await partner.evaluate(() => {
      document.body.insertAdjacentHTML('beforeend', '<label id="flat-label">Flat number</label><textarea aria-labelledby="flat-label"></textarea>')
    })
    const shot = await helper(studio, 'shot')
    expect(shot.result.privateRequired).toBe(true)
    expect(shot.result.data).toBeUndefined()
    await expect(partner.getByText('Fixture home address')).toBeVisible()
    expect((await helper(studio, 'type', { text: 'agent input' })).ok).toBe(false)
    expect((await helper(studio, 'resume')).ok).toBe(false)
    await partner.locator('textarea').evaluate(field => field.remove())
    await partner.evaluate(() => document.body.insertAdjacentHTML('beforeend', '<h2>Saved addresses</h2>'))
    expect((await helper(studio, 'resume')).ok).toBe(false)
    await partner.getByRole('heading', { name: 'Saved addresses' }).evaluate(heading => heading.remove())
    expect((await helper(studio, 'resume')).ok).toBe(true)
    expect((await helper(studio, 'text')).result.text).toContain('Tap repair')
    expect((await helper(studio, 'release')).ok).toBe(true)
  } finally { await context.close() }
})

test('the helper separates restaurant search, a city picker and device-location controls', async () => {
  const context = await launchHelper()
  try {
    const studio = context.pages()[0]
    await studio.route('http://127.0.0.1:5173/**', route => route.fulfill({ contentType: 'text/html', body: '<h1>Studio</h1>' }))
    await studio.goto('http://127.0.0.1:5173/')
    const url = 'https://www.district.in/dining/bangalore/restaurants'
    await context.route(url, route => route.fulfill({ contentType: 'text/html', body: `
      <label>Find a restaurant<input type="search" id="venue"></label>
      <span id="city-label">City or locality</span><input id="city" type="search" aria-labelledby="city-label">
      <button id="gps" aria-label="Use my current location"></button>
      <button id="manual">Select a location</button><button id="confirm">Use this location</button>
      <geolocation tabindex="0"></geolocation>
    ` }))
    const opened = await helper(studio, 'open', { url, site: 'district' })
    expect(opened.ok, opened.error).toBe(true)
    const partner = context.pages().find(page => page !== studio)!
    await partner.goto(url)
    const probe = () => helper(studio, 'probe', { x: null, y: null, final: 'pay' }).then(reply => reply.result.info)
    await partner.locator('#city').fill('Example street')
    expect(await probe()).toMatchObject({ locationField: true, search: false, deviceLocation: false, text: '' })
    expect((await helper(studio, 'focused', { recoverSearch: true })).result.focused).toBe(true)
    expect(await probe()).toMatchObject({ locationField: false, search: true })
    await expect(partner.locator('#venue')).toBeFocused()
    for (const selector of ['#gps', 'geolocation']) {
      await partner.locator(selector).focus()
      expect(await probe()).toMatchObject({ deviceLocation: true })
    }
    for (const selector of ['#manual', '#confirm']) {
      await partner.locator(selector).focus()
      expect(await probe()).toMatchObject({ deviceLocation: false })
    }
    await partner.locator('#gps').evaluate(button => { button.addEventListener('click', () => button.setAttribute('data-activated', 'yes')) })
    await partner.locator('#gps').focus()
    const gps = await helper(studio, 'key', { combo: 'Enter' })
    expect(gps.result.privateRequired).toBe(true)
    await expect(partner.locator('#gps')).not.toHaveAttribute('data-activated', 'yes')
    expect((await helper(studio, 'resume')).ok).toBe(true)
    await partner.locator('#manual').focus()
    expect((await helper(studio, 'key', { combo: 'Enter' })).ok).toBe(true)
  } finally { await context.close() }
})

for (const displayScale of [1, 2]) test(`the unpacked helper controls the native pane at ${displayScale}× and resumes on its receipt`, async () => {
  const context = await launchHelper(displayScale)
  try {
    await context.route('https://m.uber.com/**', route => route.fulfill({
      contentType: 'text/html', body: route.request().url().endsWith('/receipt')
        ? '<h1>Booking reference CAB-4567</h1>'
        : '<label>Destination <input autofocus></label><a href="https://gateway.test/">Continue</a>',
    }))
    await context.route('https://gateway.test/**', route => route.fulfill({
      contentType: 'text/html', body: '<label>Test payment field <input></label><a href="https://m.uber.com/receipt">Finish</a>',
    }))
    const studio = context.pages()[0]
    await studio.route('http://127.0.0.1:5173/**', route => route.fulfill({ contentType: 'text/html', body: '<h1>Studio</h1>' }))
    await studio.goto('http://127.0.0.1:5173/')
    const opened = await helper(studio, 'open', { url: 'https://m.uber.com/', site: 'uber' })
    expect(opened.ok, opened.error).toBe(true)
    const partner = context.pages().find(page => page !== studio)!
    // A tabs.create navigation can start before Playwright attaches its routes.
    await partner.goto('https://m.uber.com/')
    await expect(partner.getByLabel('Destination')).toBeVisible()
    await partner.getByLabel('Destination').focus()
    const worker = context.serviceWorkers()[0]
    const splits = await worker.evaluate(async () => {
      const { tabs } = (globalThis as unknown as { chrome: { tabs: { createSplit?: unknown; query: (q: object) => Promise<{ splitViewId?: number }[]> } } }).chrome
      return typeof tabs.createSplit === 'function' ? (await tabs.query({})).map(tab => tab.splitViewId) : null
    })
    if (splits) {
      expect(opened.result.split).toBe(true)
      expect(splits).toHaveLength(2)
      expect(splits[0]).toBeGreaterThanOrEqual(0)
      expect(splits[0]).toBe(splits[1])
    }
    if (opened.result.split) {
      // Derive the target the way the model does: from actual screenshot pixels.
      // A split compositor can capture a different area from the layout viewport.
      await partner.evaluate(() => {
        const button = document.createElement('button')
        button.textContent = 'Choose Airport'
        button.style.cssText = 'position:fixed;left:108px;top:211px;width:90px;height:35px;background:#23e79a;border:0;color:#000'
        button.addEventListener('click', event => { if (event.isTrusted) button.dataset.clicked = 'yes' })
        document.body.appendChild(button)
      })
      const cdp = await context.newCDPSession(partner)
      const { windowId } = await cdp.send('Browser.getWindowForTarget')
      const sizes = new Set<number>()
      for (const width of [1280, 1040]) {
        await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 940, deviceScaleFactor: displayScale, mobile: false })
        expect(await partner.evaluate(() => devicePixelRatio)).toBe(displayScale)
        await cdp.send('Browser.setWindowBounds', { windowId, bounds: { width, height: 800 } })
        const shot = await helper(studio, 'shot', { format: 'png' })
        expect(shot.ok, shot.error).toBe(true)
        const point = await studio.evaluate(async base64 => {
          const img = new Image()
          img.src = 'data:image/png;base64,' + base64
          await img.decode()
          const canvas = document.createElement('canvas')
          canvas.width = img.naturalWidth
          canvas.height = img.naturalHeight
          const ctx = canvas.getContext('2d')!
          ctx.drawImage(img, 0, 0)
          const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data
          let minX = canvas.width, minY = canvas.height, maxX = 0, maxY = 0
          for (let i = 0; i < pixels.length; i += 4) {
            if (pixels[i] !== 35 || pixels[i + 1] !== 231 || pixels[i + 2] !== 154) continue
            const x = (i / 4) % canvas.width, y = Math.floor(i / 4 / canvas.width)
            minX = Math.min(minX, x); minY = Math.min(minY, y)
            maxX = Math.max(maxX, x); maxY = Math.max(maxY, y)
          }
          if (minX > maxX) throw Error('Target is missing from captured native pane')
          return { width: canvas.width, height: canvas.height, x: (minX + maxX) / 2 / canvas.width * 1100, y: (minY + maxY) / 2 / canvas.height * 760 }
        }, String(shot.result.data))
        sizes.add(point.width)
        const probe = await helper(studio, 'probe', {x: point.x, y: point.y, final: 'Pay'})
        expect(probe.result.info).toMatchObject({text:'Choose Airport'})
        await partner.getByRole('button', {name:'Choose Airport'}).evaluate(button => button.removeAttribute('data-clicked'))
        expect((await helper(studio, 'click', point)).ok).toBe(true)
        await expect(partner.getByRole('button', {name:'Choose Airport'})).toHaveAttribute('data-clicked', 'yes')
      }
      expect(sizes.size).toBeGreaterThan(1)
      await cdp.send('Emulation.clearDeviceMetricsOverride')
      await cdp.detach()
      await partner.getByLabel('Destination').focus()
    }
    expect((await helper(studio, 'type', { text: 'Indiranagar' })).ok).toBe(true)
    await expect(partner.getByLabel('Destination')).toHaveValue('Indiranagar')
    // A partner can render card fields in place, without navigating to /checkout.
    await partner.evaluate(() => {
      const card = document.createElement('input')
      card.autocomplete = 'cc-number'
      document.body.append(card)
    })
    const sensitive = await helper(studio, 'shot')
    expect(sensitive.ok).toBe(false)
    expect(sensitive.result.privateRequired).toBe(true)
    expect((await helper(studio, 'resume')).ok).toBe(false)
    await partner.locator('input[autocomplete="cc-number"]').evaluate(field => field.remove())
    expect((await helper(studio, 'resume')).ok).toBe(true)
    const pause = await helper(studio, 'pause')
    expect(pause.ok, pause.error).toBe(true)
    await partner.getByRole('link', { name: 'Continue' }).click()
    await partner.getByLabel('Test payment field').fill('private test value')
    expect((await helper(studio, 'shot')).ok).toBe(false)
    expect((await helper(studio, 'type', { text: 'agent input' })).ok).toBe(false)
    expect((await helper(studio, 'resume')).ok).toBe(false)
    await expect(partner.getByLabel('Test payment field')).toHaveValue('private test value')
    await partner.getByRole('link', { name: 'Finish' }).click()
    const resumed = await helper(studio, 'resume')
    expect(resumed.ok, resumed.error).toBe(true)
    expect((await helper(studio, 'text')).result.text).toContain('CAB-4567')
    expect(context.pages()).toHaveLength(2)
    expect((await helper(studio, 'release')).ok).toBe(true)
    await expect.poll(() => context.pages().length).toBe(1)
  } finally { await context.close() }
})
