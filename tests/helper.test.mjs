import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from 'node:vm'

const worker = await readFile(new URL('../extension/background.js', import.meta.url), 'utf8')

function event() {
  const listeners = []
  return { addListener: listener => listeners.push(listener), fire: (...args) => Promise.all(listeners.map(listener => listener(...args))) }
}

function studio({ split, screenshot } = {}) {
  const windows = new Set([7])
  const tabs = new Map([[10, { id: 10, windowId: 7, active: true }], [11, { id: 11, windowId: 7, active: false }]])
  const connect = event(), removed = event(), detached = event()
  const creates = [], commands = [], calls = [], attached = new Set(), timers = new Map()
  let next = 12, timer = 0
  const chrome = {
    windows: {
      create: async () => { windows.add(8); return { id: 8, tabs: [await chrome.tabs.create({ windowId: 8, active: true })] } },
    },
    tabs: {
      create: async options => {
        creates.push(options)
        if (options.splitWithTabId !== undefined && split !== 'available') throw new Error('Split is unavailable')
        const tab = { ...options, id: next++, status: 'complete', splitViewId: options.splitWithTabId === undefined ? -1 : 0 }
        tabs.set(tab.id, tab)
        return tab
      },
      get: async id => tabs.get(id),
      update: async (id, options) => {
        if (options.active) for (const tab of tabs.values()) tab.active = false
        return Object.assign(tabs.get(id), options)
      },
      remove: async id => { tabs.delete(id); await removed.fire(id) },
      onUpdated: event(), onRemoved: removed,
    },
    debugger: {
      async attach({ tabId }) {
        if (tabs.get(tabId).busy) throw new Error('Another debugger is attached')
        attached.add(tabId)
      },
      async sendCommand({ tabId }, method, params) {
        assert(attached.has(tabId))
        commands.push(method)
        calls.push({ method, params })
        if (method === 'Page.getLayoutMetrics') return { cssVisualViewport: tabs.get(tabId).viewport }
        if (method === 'Runtime.evaluate') {
          const tab = tabs.get(tabId)
          const value = params.expression.includes('function privateScreen(') ? !!tab.privateScreen : tab.text
          return { result: { value } }
        }
        if (method === 'Page.captureScreenshot') return screenshot ? screenshot() : { data: 'pixels' }
        return {}
      },
      async detach(source) { attached.delete(source.tabId); await detached.fire(source) },
      onDetach: detached,
    },
    runtime: { onConnect: connect, getPlatformInfo: async () => ({}) },
  }
  if (split) chrome.tabs.createSplit = () => {}
  vm.runInNewContext(worker, {
    chrome, navigator: { userAgent: 'Chrome' }, URL, setTimeout: queueMicrotask,
    setInterval(fn, ms) { const id = ++timer; timers.set(id, { fn, ms }); return id }, clearInterval: id => timers.delete(id),
  })
  async function port() {
    const replies = []
    const connection = { name: 'studio', sender: { tab: tabs.get(10) }, onMessage: event(), onDisconnect: event(), postMessage: reply => replies.push(reply) }
    await connect.fire(connection)
    let request = 0
    return {
      replies,
      async call(op, args = {}) {
        const id = ++request
        await connection.onMessage.fire({ type: 'command', op, args, id })
        return replies.find(reply => reply.type === 'result' && reply.id === id)
      },
      focus: () => connection.onMessage.fire({ type: 'local', op: 'focus' }),
      stop: () => connection.onMessage.fire({ type: 'local', op: 'stop' }),
      disconnect: () => connection.onDisconnect.fire(),
    }
  }
  async function redirect(tabId, url) {
    tabs.get(tabId).url = url
    await chrome.tabs.onUpdated.fire(tabId, { url })
  }
  const frame = () => [...timers.values()].find(item => item.ms === 350)?.fn()
  return { windows, tabs, port, commands, calls, creates, attached, timers, redirect, frame }
}

test('partner runs stay in the Studio window and release only their own background tab', async () => {
  const browser = studio(), owner = await browser.port()
  for (let attempt = 0; attempt < 2; attempt++) {
    const opened = await owner.call('open', { url: 'https://www.redbus.in/' })
    assert.equal(opened.ok, true, opened.error)
    assert.equal(browser.windows.size, 1, 'opening a partner must not create a second window')
    const partner = [...browser.tabs.values()].at(-1)
    assert.equal(partner.windowId, 7)
    assert.equal(partner.active, false)
    assert.equal(browser.tabs.get(10).active, true)
    assert.equal((await owner.call('release')).ok, true)
    assert.deepEqual([...browser.tabs.keys()], [10, 11])
  }
})

test('double starts, other Studio tabs and disconnect cannot leave extra partner tabs', async () => {
  const browser = studio(), owner = await browser.port(), other = await browser.port()
  const open = port => port.call('open', { url: 'https://www.redbus.in/' })
  await Promise.all([open(owner), open(owner), open(other)])
  assert.equal(browser.tabs.size, 3)
  assert.equal((await other.call('type', { text: 'Delhi' })).ok, false)
  await other.stop()
  await other.focus()
  assert.equal(browser.tabs.get(12).active, false)
  await owner.disconnect()
  assert.deepEqual([...browser.tabs.keys()], [10, 11])
  assert.equal((await open(other)).ok, true)
  await other.stop()
  assert.deepEqual([...browser.tabs.keys()], [10, 11])
})

test('native split and older or already-split windows all open exactly one partner in Studio', async () => {
  for (const split of ['available', 'rejected', undefined]) {
    const browser = studio({ split }), owner = await browser.port()
    const opened = await owner.call('open', { url: 'https://m.uber.com/' })
    assert.equal(opened.ok, true)
    assert.equal(opened.result.split, split === 'available')
    assert.deepEqual(browser.creates.map(options => options.splitWithTabId), split === 'available' ? [10] : split === 'rejected' ? [10, undefined] : [undefined])
    assert.equal(browser.tabs.size, 3)
    await owner.stop()
  }
})

test('customer takes the same tab, can visit a private payment site, and resumes on the partner receipt', async () => {
  const browser = studio(), owner = await browser.port()
  await owner.call('open', { url: 'https://m.uber.com/' })
  assert.equal((await owner.call('pause')).result.paused, true)
  assert.equal((await owner.call('pause')).ok, true)
  await owner.focus()
  assert.equal(browser.windows.size, 1)
  assert.equal(browser.tabs.get(12).active, true)
  assert.equal(browser.attached.size, 0)
  const before = browser.commands.length
  for (const op of ['click', 'shot', 'type', 'text', 'navigate', 'fill', 'probe']) {
    const reply = await owner.call(op)
    assert.equal(reply.ok, false)
    assert.equal(reply.result.privateRequired, true)
  }
  assert.equal(browser.commands.length, before)
  for (const url of ['https://payment.example/auth?private=abc', 'https://www.zomato.com/', 'http://m.uber.com/', 'https://uber.com.evil.example/', 'https://m.uber.com:8443/']) {
    await browser.redirect(12, url)
    const denied = await owner.call('resume')
    assert.equal(denied.ok, false)
    assert.equal(denied.result.closed, false)
    assert.equal(denied.result.privateRequired, false)
    assert.equal(browser.tabs.get(12).url, url)
    assert.equal(browser.commands.length, before)
    assert(!JSON.stringify(owner.replies).includes(url))
  }
  await browser.redirect(12, 'https://m.uber.com/receipt?return_token=private#account')
  browser.tabs.get(12).text = 'Confirmed ride R-123'
  assert.equal((await owner.call('resume')).result.paused, false)
  assert.equal(browser.tabs.get(10).active, true)
  assert(browser.attached.has(12))
  const receipt = await owner.call('text')
  assert.equal(receipt.result.text, 'Confirmed ride R-123')
  assert.equal(receipt.result.url, 'https://m.uber.com/receipt')
  assert(!JSON.stringify(owner.replies).includes('return_token'))
  await owner.disconnect()
  assert.equal(browser.tabs.has(12), false)
})

test('native split renders at the real pane size and maps agent coordinates after a resize', async () => {
  const browser = studio({ split: 'available' }), owner = await browser.port()
  await owner.call('open', { url: 'https://m.uber.com/' })
  assert(!browser.commands.includes('Emulation.setDeviceMetricsOverride'))
  browser.tabs.get(12).viewport = { clientWidth: 600, clientHeight: 800 }
  await owner.call('click', { x: 550, y: 190 })
  let pointer = browser.calls.filter(call => call.method === 'Input.dispatchMouseEvent').at(-1).params
  assert.deepEqual([pointer.x, pointer.y], [300, 200])
  browser.tabs.get(12).viewport.clientWidth = 460
  await owner.call('probe', { x: 550, y: 190, final: 'Pay' })
  assert(browser.calls.some(call => call.method === 'Runtime.evaluate' && call.params.expression.endsWith('([230,200,"Pay"])')))
  await owner.call('wheel', { dy: 300 })
  pointer = browser.calls.filter(call => call.method === 'Input.dispatchMouseEvent').at(-1).params
  assert.deepEqual([pointer.type, pointer.x, pointer.y], ['mouseWheel', 230, 200])
  await browser.frame()
  assert(!browser.commands.includes('Page.captureScreenshot'))
  browser.tabs.get(12).privateScreen = true
  await browser.frame()
  assert(owner.replies.some(reply => reply.type === 'private_required'))
  await owner.disconnect()
})

test('a split screenshot and its next pointer actions share the same visible rectangle', async () => {
  const browser = studio({ split: 'available' }), owner = await browser.port()
  await owner.call('open', { url: 'https://m.uber.com/' })
  const tab = browser.tabs.get(12)
  Object.assign(tab, { width: 600, height: 500, viewport: { clientWidth: 1400, clientHeight: 900, pageX: 4, pageY: 140, scale: 1, zoom: 1.25 } })
  assert.equal((await owner.call('shot', { format: 'png' })).ok, true)
  const capture = browser.calls.find(call => call.method === 'Page.captureScreenshot')
  assert.deepEqual({ ...capture.params.clip }, { x: 4, y: 140, width: 480, height: 400, scale: 1 })
  await owner.call('click', { x: 550, y: 380 })
  const pointer = browser.calls.filter(call => call.method === 'Input.dispatchMouseEvent').at(-1).params
  assert.deepEqual([pointer.x, pointer.y], [240, 200])
  await owner.disconnect()
})

test('visible private controls or an off-site redirect hand over before a screenshot is released', async () => {
  for (const reason of ['sensitive fields', 'redirect']) {
    const browser = studio(), owner = await browser.port()
    await owner.call('open', { url: 'https://m.uber.com/' })
    if (reason === 'redirect') await browser.redirect(12, 'https://pay.example/')
    else browser.tabs.get(12).privateScreen = true
    const shot = await owner.call('shot')
    assert.equal(shot.result.privateRequired, true)
    await owner.call('pause')
    assert(owner.replies.some(item => item.type === 'private_required'))
    assert(!browser.commands.includes('Page.captureScreenshot'))
    assert.equal(browser.attached.size, 0)
    if (reason === 'sensitive fields') {
      assert.equal((await owner.call('resume')).ok, false)
      assert.equal(browser.attached.size, 0)
    }
    await owner.stop()
    assert.equal(browser.tabs.has(12), true)
    assert.equal(browser.timers.size, 0)
  }
})

test('the page inspection recognizes payment and sign-in without mistaking a cab pickup for UPI', async () => {
  const browser = studio(), owner = await browser.port()
  await owner.call('open', { url: 'https://m.uber.com/' })
  await owner.call('text')
  const expression = browser.calls.find(call => call.params?.expression?.includes('function privateScreen(')).params.expression
  function inspect(field, pathname = '/') {
    const input = {
      type: 'text', tagName: 'INPUT', getAttribute: () => null, ...field,
      getBoundingClientRect: () => ({ width: 180, height: 32, left: 20, right: 200, top: 50, bottom: 82 }),
    }
    return vm.runInNewContext(expression, {
      location: { pathname }, document: { querySelectorAll: () => [input] },
      getComputedStyle: () => ({ display: 'block', visibility: 'visible' }), innerHeight: 760, innerWidth: 600,
    })
  }
  assert.equal(inspect({ id: 'pickupInput', placeholder: 'Enter pickup' }), false)
  assert.equal(inspect({ name: 'restaurantSearch' }), false)
  assert.equal(inspect({ name: 'upiId' }), true)
  assert.equal(inspect({ autocomplete: 'cc-number' }), true)
  assert.equal(inspect({ name: 'cardExpiration' }), true)
  assert.equal(inspect({ autocomplete: 'one-time-code' }), true)
  assert.equal(inspect({ tagName: 'IFRAME', src: 'https://api.razorpay.com/' }), true)
  assert.equal(inspect({}, '/checkout'), true)
  assert.equal(inspect({}, '/payment/receipt'), false)
  await owner.disconnect()
})

test('a late frame is dropped even after the same tab is handed back, and a failed attach stays private', async () => {
  let releaseFrame, announce
  const waiting = new Promise(resolve => { announce = resolve })
  const screenshot = () => new Promise(resolve => { announce(); releaseFrame = resolve })
  const browser = studio({ screenshot }), owner = await browser.port()
  await owner.call('open', { url: 'https://m.uber.com/' })
  const frame = browser.frame()
  await waiting
  await owner.call('pause')
  browser.tabs.get(12).busy = true
  assert.equal((await owner.call('resume')).ok, false)
  assert.equal(browser.attached.size, 0)
  browser.tabs.get(12).busy = false
  assert.equal((await owner.call('resume')).ok, true)
  releaseFrame({ data: 'late pixels' })
  await frame
  assert(!owner.replies.some(item => item.type === 'frame'))
  await owner.call('pause')
  await owner.disconnect()
  assert.equal(browser.tabs.has(12), true)
  assert.equal(browser.timers.size, 0)
})
