// GharSaathi helper: carries out Saathi's browser steps in a partner tab in the Studio window.
// It accepts a fixed set of operations from the GharSaathi Studio page; it never runs code sent to it.

const HOSTS = ['zomato.com', 'swiggy.com', 'uber.com', 'olacabs.com', 'redbus.in']
const WIDTH = 1100, HEIGHT = 760, FRAME_MS = 350
const MAC = navigator.userAgent.includes('Mac')
const FIELDS = {
  phone: 'input[autocomplete=tel], input[type=tel], input[name*=phone i], input[name*=mobile i]',
  otp: 'input[autocomplete=one-time-code], input[name*=otp i], input[id*=otp i]',
}
const HIDE = `${FIELDS.phone}, ${FIELDS.otp}, input[type=password] { -webkit-text-security: disc !important; }`
// Same check as the server's PROBE: what is under a point, whether it books or pays, and whether it is a sign-in field.
const PROBE = `([x, y, final]) => {
  const el = x === null ? document.activeElement : document.elementFromPoint(x, y);
  if (!el || el === document.body || el === document.documentElement) return null;
  const control = el.closest('button, a, input, [role=button], label, select, textarea') || el;
  const field = el.closest('input, textarea, [contenteditable=true]') || (control.tagName === 'LABEL' ? control.control : null);
  const text = (control.innerText || control.value || control.getAttribute('aria-label') || '').trim().slice(0, 80);
  const hint = field ? [field.type, field.name, field.id, field.autocomplete, field.getAttribute('inputmode'), field.placeholder, field.getAttribute('aria-label')].join(' ') : '';
  const clickable = control.matches('button, a, input[type=submit], input[type=button], [role=button]');
  const active = document.activeElement, box = active && active.matches('input, textarea, [contenteditable=\"\"], [contenteditable=true]') ? active.getBoundingClientRect() : null;
  const here = !!box && x !== null && x >= box.left - 30 && x <= box.right + 30 && y >= box.top - 30 && y <= box.bottom + 30;
  return {text, here, search: !!field && /search/i.test(hint), final: clickable && new RegExp(final, 'i').test(text), credential: !!field && /otp|one-time|phone|mobile|password|\\btel\\b/i.test(hint)};
}`
function focusSearchField() {
  const fields = [...document.querySelectorAll('input')].filter(field => {
    if (!['text', 'search'].includes(field.type) || field.disabled || field.readOnly || field.closest('[inert],[aria-hidden="true"]')) return false
    const hint = [field.type, field.placeholder, field.name, field.id, field.autocomplete, field.inputMode, field.getAttribute('aria-label'), field.getAttribute('role'), ...[...field.labels].map(label => label.innerText)].join(' ')
    if (!/search|restaurant name/i.test(hint) || /otp|password|phone|tel\b|mobile|one-time|address|location|postcode|e-?mail|card|upi/i.test(hint)) return false
    const box = field.getBoundingClientRect(), style = getComputedStyle(field)
    return box.width > 0 && box.height > 0 && style.visibility === 'visible' && style.opacity !== '0' && document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2) === field
  })
  if (fields.includes(document.activeElement)) return true
  if (fields.length !== 1) return false
  fields[0].focus({ preventScroll: true })
  return document.activeElement === fields[0]
}
const KEYS = {
  Enter: [13, 'Enter', '\r'], Tab: [9, 'Tab'], Escape: [27, 'Escape'], Backspace: [8, 'Backspace'], Delete: [46, 'Delete'], Space: [32, 'Space', ' '],
  ArrowUp: [38, 'ArrowUp'], ArrowDown: [40, 'ArrowDown'], ArrowLeft: [37, 'ArrowLeft'], ArrowRight: [39, 'ArrowRight'],
  PageUp: [33, 'PageUp'], PageDown: [34, 'PageDown'], Home: [36, 'Home'], End: [35, 'End'],
}
const MODIFIERS = { Alt: 1, Control: 2, Meta: 4, Shift: 8 }

let run = null

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
function allowed(url) {
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'https:' && HOSTS.some(host => parsed.hostname === host || parsed.hostname.endsWith('.' + host))
  } catch { return false }
}
const number = (value, low, high) => Math.min(high, Math.max(low, Number(value) || 0))
function command(session, method, params = {}) {
  if (run !== session) throw new Error('The partner session has ended.')
  return chrome.debugger.sendCommand({ tabId: session.tabId }, method, params)
}
async function evaluate(session, expression) {
  const reply = await command(session, 'Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
  if (reply.exceptionDetails) throw new Error('The page did not allow that step.')
  return reply.result.value
}

async function settle(session, limit = 8000) {
  const end = Date.now() + limit
  while (run === session && Date.now() < end) {
    const tab = await chrome.tabs.get(session.tabId)
    if (tab.status === 'complete') break
    await sleep(200)
  }
  await sleep(400)
}

function startFrames(session) {
  session.frames = setInterval(async () => {
    if (run !== session || session.capturing) return
    session.capturing = true
    try {
      const { data } = await command(session, 'Page.captureScreenshot', { format: 'jpeg', quality: 55 })
      if (run === session) session.port.postMessage({ type: 'frame', image: `data:image/jpeg;base64,${data}`, url: session.lastUrl })
    } catch { /* The page is between loads. */ } finally { session.capturing = false }
  }, FRAME_MS)
}

async function release(ending, keepTab = false) {
  if (!ending || run !== ending) return
  run = null
  clearInterval(ending.frames)
  if (ending.tabId === null) return
  try { await chrome.debugger.detach({ tabId: ending.tabId }) } catch { /* Already detached. */ }
  if (!keepTab) await chrome.tabs.remove(ending.tabId).catch(() => undefined)
}

async function open(port, url) {
  if (!allowed(url)) throw new Error('The helper only opens partner websites.')
  if (run) throw new Error('A partner session is already running.')
  const windowId = port.sender?.tab?.windowId
  if (!Number.isInteger(windowId) || windowId < 0) throw new Error('Open Voice Studio in a Chrome tab to start.')
  const session = { tabId: null, port, lastUrl: url, mouse: { x: WIDTH / 2, y: HEIGHT / 2 } }
  run = session
  try {
    const tab = await chrome.tabs.create({ windowId, active: false, url })
    if (run !== session) { await chrome.tabs.remove(tab.id); throw new Error('The partner session has ended.') }
    session.tabId = tab.id
    await chrome.debugger.attach({ tabId: tab.id }, '1.3')
    await command(session, 'Emulation.setDeviceMetricsOverride', { width: WIDTH, height: HEIGHT, deviceScaleFactor: 1, mobile: false })
    await command(session, 'Emulation.setFocusEmulationEnabled', { enabled: true })
    await settle(session, 15000)
    if (run !== session) throw new Error('The partner session has ended.')
    startFrames(session)
    return {}
  } catch (error) { await release(session); throw error }
}

async function key(send, combo) {
  const parts = String(combo).split('+')
  const main = parts.pop() || ''
  let modifiers = 0
  for (const part of parts) modifiers |= MODIFIERS[part === 'ControlOrMeta' ? (MAC ? 'Meta' : 'Control') : part] ?? 0
  if (main.toLowerCase() === 'a' && modifiers & (MAC ? 4 : 2)) {
    await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, modifiers, commands: ['selectAll'] })
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, modifiers })
    return
  }
  const known = KEYS[main]
  const single = main.length === 1
  const event = known
    ? { key: main === 'Space' ? ' ' : main, code: known[1], windowsVirtualKeyCode: known[0], text: modifiers ? undefined : known[2] }
    : { key: main, code: single ? `Key${main.toUpperCase()}` : main, windowsVirtualKeyCode: single ? main.toUpperCase().charCodeAt(0) : 0, text: single && !modifiers ? main : undefined }
  await send('Input.dispatchKeyEvent', { type: event.text ? 'keyDown' : 'rawKeyDown', modifiers, ...event })
  await send('Input.dispatchKeyEvent', { type: 'keyUp', modifiers, key: event.key, code: event.code, windowsVirtualKeyCode: event.windowsVirtualKeyCode })
}

async function handle(port, op, args) {
  if (op === 'open') return open(port, String(args.url || ''))
  const session = run
  if (op === 'release') { if (session?.port === port) await release(session); return {} }
  if (session?.port !== port || session.tabId === null) throw new Error('The partner tab is no longer connected.')
  const send = (method, params) => command(session, method, params)
  const read = expression => evaluate(session, expression)
  switch (op) {
    case 'navigate': {
      const url = String(args.url || '')
      if (!allowed(url)) throw new Error('Only the partner website can be opened.')
      await chrome.tabs.update(run.tabId, { url })
      await settle(session)
      return {}
    }
    case 'back': await chrome.tabs.goBack(session.tabId); await settle(session); return {}
    case 'forward': await chrome.tabs.goForward(session.tabId); await settle(session); return {}
    case 'settle': await settle(session, 5000); return {}
    case 'shot': {
      const hide = `(() => { const s = document.createElement('style'); s.id = '__gharsaathi_hide'; s.textContent = ${JSON.stringify(HIDE)}; document.documentElement.appendChild(s); })()`
      await read(hide).catch(() => undefined)
      try {
        const format = args.format === 'jpeg' ? 'jpeg' : 'png'
        const { data } = await send('Page.captureScreenshot', { format, ...(format === 'jpeg' ? { quality: number(args.quality, 30, 90) } : {}) })
        return { data }
      } finally {
        await read(`document.getElementById('__gharsaathi_hide')?.remove()`).catch(() => undefined)
      }
    }
    case 'click': {
      const x = number(args.x, 0, WIDTH), y = number(args.y, 0, HEIGHT), button = ['left', 'right', 'middle'].includes(args.button) ? args.button : 'left'
      const clickCount = number(args.count, 1, 3)
      run.mouse = { x, y }
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button, clickCount })
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button, clickCount })
      return {}
    }
    case 'move': {
      run.mouse = { x: number(args.x, 0, WIDTH), y: number(args.y, 0, HEIGHT) }
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...run.mouse })
      return {}
    }
    case 'wheel':
      await send('Input.dispatchMouseEvent', { type: 'mouseWheel', ...run.mouse, deltaX: number(args.dx, -3000, 3000), deltaY: number(args.dy, -3000, 3000) })
      return {}
    case 'type': {
      const delay = number(args.delay, 0, 100)
      const text = String(args.text || '').slice(0, 500)
      if (!delay) { await send('Input.insertText', { text }); return {} }
      for (const character of text) {
        await send('Input.insertText', { text: character })
        if (delay) await sleep(delay)
      }
      return {}
    }
    case 'key': await key(send, args.combo); return {}
    case 'probe': {
      const final = String(args.final || '').slice(0, 300)
      const point = args.x === null || args.x === undefined ? [null, null] : [number(args.x, 0, WIDTH), number(args.y, 0, HEIGHT)]
      return { info: await read(`(${PROBE})(${JSON.stringify([...point, final])})`) }
    }
    case 'text': return { text: await read('document.body ? document.body.innerText.slice(0, 20000) : ""') }
    case 'focused': return { focused: await read(args.recoverSearch === true ? `(${focusSearchField})()` : `!!document.activeElement && document.activeElement.matches('input, textarea, [contenteditable=""], [contenteditable=true]')`) }
    case 'count': {
      const selector = FIELDS[args.kind]
      if (!selector) throw new Error('Unknown field.')
      return { count: await read(`document.querySelectorAll(${JSON.stringify(selector)}).length`) }
    }
    case 'fill': {
      const selector = FIELDS[args.kind], value = String(args.value || '')
      if (!selector || !/^\d{4,12}$/.test(value)) throw new Error('Only a mobile number or OTP can be filled in.')
      const found = await read(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false; el.focus(); el.select?.(); return true; })()`)
      if (!found) throw new Error('No field was found.')
      await send('Input.insertText', { text: value })
      return {}
    }
    default: throw new Error('Unknown step.')
  }
}

chrome.runtime.onConnect.addListener(port => {
  if (port.name !== 'studio') { port.disconnect(); return }
  port.onMessage.addListener(async message => {
    if (message.type === 'local' && message.op === 'stop') {
      if (run?.port === port) await release(run)
      return
    }
    if (message.type === 'local' && message.op === 'focus') {
      const session = run
      if (session?.port === port && session.tabId !== null) {
        await release(session, true)
        await chrome.tabs.update(session.tabId, { active: true }).catch(() => undefined)
        port.postMessage({ type: 'closed', reason: 'takeover' })
      }
      return
    }
    if (message.type !== 'command') return
    try {
      const result = await handle(port, String(message.op), message.args || {})
      port.postMessage({ type: 'result', id: message.id, ok: true, result: { ...result, url: run?.port === port ? run.lastUrl : undefined, closed: run?.port !== port } })
    } catch (error) {
      port.postMessage({ type: 'result', id: message.id, ok: false, error: String(error?.message || error).slice(0, 200), result: { closed: run?.port !== port } })
    }
  })
  port.onDisconnect.addListener(() => { if (run?.port === port) return release(run) })
})

// Keeps the agent on the partner website: anything else is sent back to the last partner page.
chrome.tabs.onUpdated.addListener((tabId, change) => {
  if (!run || tabId !== run.tabId || !change.url) return
  if (allowed(change.url)) run.lastUrl = change.url
  else if (change.url !== 'about:blank') void chrome.tabs.update(tabId, { url: run.lastUrl })
})

function closed(keepTab = false) {
  if (!run) return
  const ending = run
  void release(ending, keepTab)
  try { ending.port.postMessage({ type: 'closed' }) } catch { /* The Studio page is gone. */ }
}
chrome.tabs.onRemoved.addListener(tabId => { if (run && tabId === run.tabId) closed(true) })
chrome.debugger.onDetach.addListener(source => { if (run && source.tabId === run.tabId) closed() })
