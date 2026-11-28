// GharSaathi helper: carries out Saathi's browser steps in a partner tab in the Studio window.
// It accepts a fixed set of operations from the GharSaathi Studio page; it never runs code sent to it.

const HOSTS = ['urbancompany.com', 'district.in', 'zomato.com', 'swiggy.com', 'uber.com', 'olacabs.com', 'redbus.in']
const WIDTH = 1100, HEIGHT = 760, FRAME_MS = 350
const MAC = navigator.userAgent.includes('Mac')
const FIELDS = {
  phone: 'input[autocomplete=tel], input[type=tel], input[name*=phone i], input[name*=mobile i]',
  otp: 'input[autocomplete=one-time-code], input[name*=otp i], input[id*=otp i]',
}
const HIDE = `${FIELDS.phone}, ${FIELDS.otp}, input[type=password] { -webkit-text-security: disc !important; }`
const PAYMENT_FIELD = /cc-|card[\s_-]?(?:number|num|holder|no\b)|expir(?:ation|y|es?)|cvv|cvc|(?:\b|_)(?:upi|vpa)/i
const PAYMENT_FRAME = /payment|checkout|card.?number|secure.?card|cvv|cvc|razorpay|cashfree|payu\.in|stripe\.com/i
const URBAN_LOCATION = ':is([data-key="locationSearch"] [tabindex="0"], [data-testid="header-address"], [data-testid="header-mobile-address"] button, [data-testid="header-desktop-row"] > button:first-of-type:not([data-testid="profile-button"]))'
// UC renders its desktop cart summary as a focusable div containing an unlabelled SVG.
const URBAN_CART = '[data-key="categoryCartSummary"], [data-testid*="cart" i], [data-key*="cart" i], [data-icon*="cart" i], [aria-label*="cart" i], [title*="cart" i], [alt*="cart" i], [aria-label*="basket" i], [title*="basket" i], [data-testid*="basket" i]'
// Evaluate locally before exposing pixels or sending input. Only the boolean leaves the page.
function privateScreen(paymentField, paymentFrame, locationControl, purpose) {
  if (/\/(?:pay|payment|checkout|login|sign-?in)\/?$/i.test(location.pathname)) return true
  const urban = location.hostname === 'urbancompany.com' || location.hostname?.endsWith('.urbancompany.com')
  if (urban) {
    if (/(?:^|\/)(?:saved-addresses|add-address|address-details|addresses)(?:\/|$)/i.test(location.pathname)) return true
    const pageText = document.body?.innerText || ''
    if (/^(?:saved addresses|(?:select|choose) (?:a |your )?saved address|(?:enter|add) address details)\s*$/im.test(pageText)) return true
    if (document.documentElement.hasAttribute('data-orion-sheet-open') && /^use (?:my )?current location\s*$/im.test(pageText)) return true
    // The catalogue header can show the customer's complete saved address even before checkout.
    if (!document.getElementById('__gharsaathi_location')) {
      const style = document.createElement('style')
      style.id = '__gharsaathi_location'
      style.textContent = `${locationControl} p, #ucAppSplash .cv-tx { visibility: hidden !important } ${locationControl}::after { content: "Location"; position: absolute; left: 42px; top: 50%; transform: translateY(-50%); pointer-events: none }`
      document.documentElement.appendChild(style)
    }
  }
  return [...document.querySelectorAll('input, textarea, iframe')].some(el => {
    const box = el.getBoundingClientRect(), style = getComputedStyle(el)
    if (!box.width || !box.height || style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false
    if (el !== document.activeElement && (box.bottom <= 0 || box.right <= 0 || box.top >= innerHeight || box.left >= innerWidth)) return false
    if (el.tagName === 'IFRAME') return paymentFrame.test([el.src, el.name, el.title].join(' '))
    const hint = [el.autocomplete, el.name, el.id, el.placeholder, el.getAttribute('aria-label')].join(' ')
    if (urban) {
      // UC's city and society search suggests individual landmarks rather than whole-city service areas.
      if (purpose(el).locationField) return true
      const labels = [...(el.labels || [])].map(label => label.innerText)
      const labelled = (el.getAttribute('aria-labelledby') || '').split(/\s+/).map(id => document.getElementById(id)?.textContent)
      const words = [hint, ...labels, ...labelled].join(' ').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]/g, ' ')
      if (/\b(?:street address|address line\s*[123]|(?:full|complete|exact|home|service) address|(?:flat|house|apartment|unit|building|door|floor)\s*(?:no\.?|number|name)\b|house\s*\/\s*flat|flat\s*\/\s*house)\b/i.test(words)) return true
    }
    return el.type === 'password' || el.type === 'tel' || paymentField.test(hint) || /one-time-code|otp|username|mobile.?number|phone.?number/i.test(hint)
  })
}
const PRIVATE_SCREEN = `(${privateScreen})(${PAYMENT_FIELD}, ${PAYMENT_FRAME}, ${JSON.stringify(URBAN_LOCATION)}, ${fieldPurpose})`
function fieldPurpose(field) {
  const labels = [...(field.labels || [])].map(label => label.innerText)
  for (const id of (field.getAttribute('aria-labelledby') || '').split(/\s+/).filter(Boolean)) labels.push(document.getElementById(id)?.textContent)
  const hint = [field.type, field.name, field.id, field.autocomplete, field.inputMode, field.placeholder,
    field.getAttribute('role'), field.getAttribute('aria-label'), ...labels].join(' ')
  const words = hint.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]/g, ' ')
  const area = /\b(?:city|locality|location|area|landmark|neighbou?rhood|address|postcode|postal code|pin ?code)\b/i.test(words)
  const venue = /\b(?:restaurants?|venues?|cuisines?|dishes)\b/i.test(words)
  const route = /\b(?:pick ?up|drop ?off|destination)\b/i.test(words)
  const locationField = area && !venue && !route
  return { hint, locationField, search: !locationField && /search|restaurant name/i.test(words) }
}
function requestsDeviceLocation(control) {
  if (control.matches('geolocation, permission[type~="geolocation" i]')) return true
  const labelled = (control.getAttribute('aria-labelledby') || '').split(/\s+/).map(id => document.getElementById(id)?.textContent).join(' ')
  const names = [control.getAttribute('aria-label'), labelled, control.title, control.innerText, control.matches('input[type=button], input[type=submit]') ? control.value : '']
  return names.some(name => name && /^(?:(?:use|get|share|find)\s+(?:(?:my|your|device|current|precise|live)\s+)+location|(?:auto[- ]?)?detect\s+(?:(?:my|your|current)\s+)*location|allow\s+(?:access to\s+)?(?:(?:my|your|current)\s+)*location|enable\s+location|(?:use|enable)\s+gps|locate me|current location\s*$)\b/i.test(name.trim()))
}
// Same check as the server's PROBE: what is under a point, whether it books or pays, and whether it is a sign-in field.
const PROBE = `([x, y, final]) => {
  const el = x === null ? document.activeElement : document.elementFromPoint(x, y);
  if (!el || el === document.body || el === document.documentElement) return null;
  const control = el.closest('button, a, input, [role=button], label, select, textarea, geolocation, permission[type~="geolocation" i]') || el.closest('[aria-label], [title]') || el;
  const field = el.closest('input, textarea, [contenteditable=true]') || (control.tagName === 'LABEL' ? control.control : null);
  const privateHeader = document.getElementById('__gharsaathi_location') && el.closest(${JSON.stringify(URBAN_LOCATION)});
  const text = privateHeader ? 'Location' : (control.innerText || control.value || control.getAttribute('aria-label') || '').trim().slice(0, 80);
  const link = document.getElementById('__gharsaathi_location') && el.closest('a[href]');
  const linkPath = link && link.protocol === 'https:' && (link.hostname === 'urbancompany.com' || link.hostname.endsWith('.urbancompany.com')) ? link.pathname : undefined;
  const action = el.closest('a,button,[role=button],[tabindex="0"]');
  const cartControl = !!document.getElementById('__gharsaathi_location') && !!(el.closest(${JSON.stringify(URBAN_CART)}) || action?.querySelector(${JSON.stringify(URBAN_CART)}) || (linkPath && /(?:^|\\/)(?:cart|basket|checkout)(?:\\/|$)/i.test(linkPath)));
  const {hint, locationField, search} = field ? (${fieldPurpose})(field) : {hint: '', locationField: false, search: false};
  const deviceLocation = (!field || control.matches('input[type=button], input[type=submit]')) && (${requestsDeviceLocation})(control);
  const clickable = control.matches('button, a, input[type=submit], input[type=button], [role=button]');
  const active = document.activeElement, box = active && active.matches('input, textarea, [contenteditable=\"\"], [contenteditable=true]') ? active.getBoundingClientRect() : null;
  const here = !!box && x !== null && (field ? active === field : x >= box.left - 30 && x <= box.right + 30 && y >= box.top - 30 && y <= box.bottom + 30);
  const credential = !!field && /otp|one-time|phone|mobile|password|username|e-?mail|\\btel\\b/i.test(hint);
  const payment = (!!field && ${PAYMENT_FIELD}.test(hint)) || (clickable && /\\b(pay(?:ment)?|checkout|check out|upi)\\b/i.test(text))
    || (el.tagName === 'IFRAME' && ${PAYMENT_FRAME}.test([el.src, el.name, el.title].join(' ')));
  return {text: credential || locationField || (payment && field) ? '' : text, here, locationField: !!privateHeader || locationField, addressPicker: !!privateHeader, linkPath, cartControl, deviceLocation, search, final: clickable && new RegExp(final, 'i').test(text), credential, payment};
}`
function focusSearchField(purpose) {
  const fields = [...document.querySelectorAll('input')].filter(field => {
    if (!['text', 'search'].includes(field.type) || field.disabled || field.readOnly || field.closest('[inert],[aria-hidden="true"]')) return false
    const { hint, search } = purpose(field)
    if (!search || /otp|password|phone|tel\b|mobile|one[ -]time|e[ -]?mail|card|upi/i.test(hint)) return false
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
function partnerHost(url) {
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'https:' || parsed.port || parsed.username || parsed.password) return null
    return HOSTS.find(host => parsed.hostname === host || parsed.hostname.endsWith('.' + host)) ?? null
  } catch { return null }
}
function visibleAddress(url) {
  const parsed = new URL(url)
  return parsed.origin + parsed.pathname
}
const number = (value, low, high) => Math.min(high, Math.max(low, Number(value) || 0))
class PrivateStep extends Error {
  constructor(message = 'You have control of the partner tab. Resume from Studio when you are back on the partner website.') { super(message) }
}
function checkOwner(session, epoch, mode = 'agent') {
  if (run !== session) throw new Error('The partner session has ended.')
  if (session.mode !== mode || session.epoch !== epoch) throw new PrivateStep()
}
function onPartner(session, tab) {
  return partnerHost(tab?.url) === session.host && (!tab.pendingUrl || partnerHost(tab.pendingUrl) === session.host)
}
async function inspect(session, epoch, mode = 'agent') {
  checkOwner(session, epoch, mode)
  const tab = await chrome.tabs.get(session.tabId)
  checkOwner(session, epoch, mode)
  let sensitive = !onPartner(session, tab)
  if (!sensitive) {
    const result = await chrome.debugger.sendCommand({ tabId: session.tabId }, 'Runtime.evaluate', { expression: PRIVATE_SCREEN, returnByValue: true })
    checkOwner(session, epoch, mode)
    if (result.exceptionDetails || typeof result.result?.value !== 'boolean') throw new Error('The partner page is loading.')
    sensitive = result.result.value
  }
  if (sensitive) {
    if (mode === 'agent') await pause(session, true)
    throw new PrivateStep()
  }
}
async function command(session, epoch, method, params = {}) {
  await inspect(session, epoch)
  checkOwner(session, epoch)
  const result = await chrome.debugger.sendCommand({ tabId: session.tabId }, method, params)
  checkOwner(session, epoch)
  return result
}
async function evaluate(send, expression) {
  const reply = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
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
  const epoch = session.epoch
  session.frames = setInterval(async () => {
    if (run !== session || session.mode !== 'agent' || session.epoch !== epoch || session.capturing) return
    session.capturing = true
    try {
      if (session.split) {
        await inspect(session, epoch)
        return
      }
      const { data } = await command(session, epoch, 'Page.captureScreenshot', { format: 'jpeg', quality: 55 })
      await inspect(session, epoch)
      checkOwner(session, epoch)
      session.port.postMessage({ type: 'frame', image: `data:image/jpeg;base64,${data}`, url: session.lastUrl })
    } catch { /* The page is between loads. */ } finally { session.capturing = false }
  }, FRAME_MS)
}

async function release(ending, keepTab = false) {
  if (!ending || run !== ending) return
  run = null
  clearInterval(ending.frames)
  clearInterval(ending.keepAlive)
  if (ending.tabId === null) return
  if (ending.attached) await detach(ending)
  if (!keepTab && ending.mode !== 'private' && ending.mode !== 'resuming') await chrome.tabs.remove(ending.tabId).catch(() => undefined)
}

async function detach(session) {
  const target = { tabId: session.tabId }
  if (session.host === 'urbancompany.com') {
    await chrome.debugger.sendCommand(target, 'Runtime.evaluate', { expression: "document.getElementById('__gharsaathi_location')?.remove()" }).catch(() => undefined)
  }
  await chrome.debugger.detach(target).catch(() => undefined)
}

async function attach(session, epoch) {
  const target = { tabId: session.tabId }
  await chrome.debugger.attach(target, '1.3')
  if (run !== session || session.epoch !== epoch) {
    await chrome.debugger.detach(target).catch(() => undefined)
    throw new PrivateStep()
  }
  session.attached = true
  if (!session.split) await chrome.debugger.sendCommand(target, 'Emulation.setDeviceMetricsOverride', { width: WIDTH, height: HEIGHT, deviceScaleFactor: 1, mobile: false })
  if (run !== session || session.epoch !== epoch) throw new PrivateStep()
  await chrome.debugger.sendCommand(target, 'Emulation.setFocusEmulationEnabled', { enabled: true })
}

async function pause(session, detected = false) {
  if (session.mode !== 'private') {
    session.mode = 'private'
    session.epoch++
    session.capturedViewport = null
    clearInterval(session.frames)
    // Chrome can suspend a Manifest V3 worker once the debugger is detached.
    // Keep this customer's pending handback alive without reading the private tab.
    session.keepAlive ??= setInterval(() => { void chrome.runtime.getPlatformInfo() }, 20000)
    session.handoff = (async () => {
      if (session.attached) {
        session.attached = false
        await detach(session)
      }
      if (run === session && session.mode === 'private') {
        await chrome.tabs.update(session.tabId, { active: true }).catch(() => undefined)
        if (detected) session.port.postMessage({ type: 'private_required' })
      }
    })()
  }
  await session.handoff
  return { paused: true }
}

async function resume(session) {
  if (session.mode !== 'private') throw new Error('The partner tab is not waiting for you to resume.')
  await session.handoff
  if (run !== session || session.mode !== 'private') throw new Error('The handoff has already changed.')
  session.mode = 'resuming'
  const epoch = ++session.epoch
  try {
    if (!onPartner(session, await chrome.tabs.get(session.tabId))) throw new Error('Return to the original partner website in the same tab, then resume.')
    if (run !== session || session.epoch !== epoch) throw new Error('The handoff has changed.')
    await attach(session, epoch)
    const tab = await chrome.tabs.get(session.tabId)
    if (run !== session || session.epoch !== epoch || !onPartner(session, tab)) throw new Error('Return to the original partner website before resuming.')
    await inspect(session, epoch, 'resuming')
    await chrome.tabs.update(session.studioId, { active: true })
    checkOwner(session, epoch, 'resuming')
    session.mode = 'agent'
    session.lastUrl = visibleAddress(tab.url)
    clearInterval(session.keepAlive)
    session.keepAlive = null
    startFrames(session)
    return { paused: false }
  } catch (error) {
    if (run === session) await pause(session)
    if (error instanceof PrivateStep) throw new Error('Finish the private step and return to a partner page without address, payment or sign-in details, then resume.')
    throw error
  }
}

async function open(port, url) {
  const host = partnerHost(url)
  if (!host) throw new Error('The helper only opens partner websites.')
  if (run) throw new Error('A partner session is already running.')
  const windowId = port.sender?.tab?.windowId
  if (!Number.isInteger(windowId) || windowId < 0) throw new Error('Open Voice Studio in a Chrome tab to start.')
  const session = { tabId: null, studioId: port.sender.tab.id, epoch: 0, mode: 'opening', host, port, lastUrl: visibleAddress(url), mouse: { x: WIDTH / 2, y: HEIGHT / 2 } }
  run = session
  try {
    const options = { windowId, active: false, url }
    let tab, split = false
    if (typeof chrome.tabs.createSplit === 'function') {
      // Chrome 155+ can place the real partner viewport beside the Studio tab.
      try {
        tab = await chrome.tabs.create({ ...options, splitWithTabId: session.studioId })
        split = Number.isInteger(tab.splitViewId) && tab.splitViewId >= 0
      } catch { /* Already split or unavailable in this window. */ }
    }
    if (!tab && run === session) tab = await chrome.tabs.create(options)
    if (!tab) throw new Error('The partner session has ended.')
    if (run !== session) { await chrome.tabs.remove(tab.id); throw new Error('The partner session has ended.') }
    session.tabId = tab.id
    session.split = split
    await settle(session, 15000)
    if (run !== session) throw new Error('The partner session has ended.')
    if (session.mode === 'opening') {
      if (onPartner(session, await chrome.tabs.get(session.tabId))) {
        try { await attach(session, session.epoch) }
        catch (error) { if (run !== session || session.mode !== 'private') throw error }
        if (session.mode === 'opening') { session.mode = 'agent'; startFrames(session) }
      } else await pause(session, true)
    }
    return { split }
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
  if (op === 'pause') return pause(session)
  if (op === 'resume') return resume(session)
  const epoch = session.epoch
  await inspect(session, epoch)
  checkOwner(session, epoch)
  const send = (method, params) => command(session, epoch, method, params)
  const read = expression => evaluate(send, expression)
  const result = await perform(session, op, args, send, read)
  await inspect(session, epoch)
  checkOwner(session, epoch)
  return result
}

// Chrome's layout viewport can be wider than its native split pane. Capture an
// explicit page rectangle so image pixels and normalized pointer actions agree,
// including when the compositor and the emulated device have different densities.
async function paneClip(session, send) {
  const tab = await chrome.tabs.get(session.tabId)
  const { cssVisualViewport: view } = await send('Page.getLayoutMetrics')
  const zoom = (view.zoom || 1) * (view.scale || 1)
  const width = Math.min(view.clientWidth, tab.width ? tab.width / zoom : view.clientWidth)
  const height = Math.min(view.clientHeight, tab.height ? tab.height / zoom : view.clientHeight)
  return { x: view.pageX || 0, y: view.pageY || 0, width, height, scale: 1 }
}

async function viewportPoint(session, send, point) {
  if (!session.split) return point
  const { clientWidth, clientHeight } = session.capturedViewport || (await send('Page.getLayoutMetrics')).cssVisualViewport
  return {
    x: Math.min(clientWidth - 1, point.x * clientWidth / WIDTH),
    y: Math.min(clientHeight - 1, point.y * clientHeight / HEIGHT),
  }
}

async function checkLocationActivation(session, read, x, y) {
  const target = await read(`(${PROBE})(${JSON.stringify([x, y, '(?!)'])})`)
  if (target?.addressPicker) {
    await pause(session)
    throw new PrivateStep('Choose your service location yourself in the Urban Company tab. Return to Studio after closing the location picker.')
  }
  if (target?.deviceLocation) {
    await pause(session)
    throw new PrivateStep('Choose a city manually, or use the current-location control and decide any Chrome permission in the partner tab. Resume Saathi after the location is selected.')
  }
}

async function perform(session, op, args, send, read) {
  switch (op) {
    case 'navigate': {
      const url = String(args.url || '')
      if (partnerHost(url) !== session.host) throw new Error('Only the original partner website can be opened.')
      await chrome.tabs.update(session.tabId, { url })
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
        const clip = session.split ? await paneClip(session, send) : null
        const { data } = await send('Page.captureScreenshot', { format, ...(clip ? { clip } : {}), ...(format === 'jpeg' ? { quality: number(args.quality, 30, 90) } : {}) })
        if (clip) session.capturedViewport = { clientWidth: clip.width, clientHeight: clip.height }
        return { data }
      } finally {
        await read(`document.getElementById('__gharsaathi_hide')?.remove()`).catch(() => undefined)
      }
    }
    case 'click': {
      const button = ['left', 'right', 'middle'].includes(args.button) ? args.button : 'left'
      const clickCount = number(args.count, 1, 3)
      session.mouse = { x: number(args.x, 0, WIDTH), y: number(args.y, 0, HEIGHT) }
      const { x, y } = await viewportPoint(session, send, session.mouse)
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
      await checkLocationActivation(session, read, x, y)
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button, clickCount })
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button, clickCount })
      return {}
    }
    case 'move': {
      session.mouse = { x: number(args.x, 0, WIDTH), y: number(args.y, 0, HEIGHT) }
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...await viewportPoint(session, send, session.mouse) })
      return {}
    }
    case 'wheel':
      await send('Input.dispatchMouseEvent', { type: 'mouseWheel', ...await viewportPoint(session, send, session.mouse), deltaX: number(args.dx, -3000, 3000), deltaY: number(args.dy, -3000, 3000) })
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
    case 'key':
      if (/(?:^|\+)(?:Enter|Space)$/.test(String(args.combo))) await checkLocationActivation(session, read, null, null)
      await key(send, args.combo)
      return {}
    case 'probe': {
      const final = String(args.final || '').slice(0, 300)
      const point = args.x == null ? { x: null, y: null } : await viewportPoint(session, send, { x: number(args.x, 0, WIDTH), y: number(args.y, 0, HEIGHT) })
      return { info: await read(`(${PROBE})(${JSON.stringify([point.x, point.y, final])})`) }
    }
    case 'text': return { text: await read("(document.querySelector('main,[role=main]') || document.body)?.innerText.slice(0, 20000) || ''") }
    case 'focused': return { focused: await read(args.recoverSearch === true ? `(${focusSearchField})(${fieldPurpose})` : `!!document.activeElement && document.activeElement.matches('input, textarea, [contenteditable=""], [contenteditable=true]')`) }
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
      if (session?.port === port && session.tabId !== null && session.mode === 'private') {
        await chrome.tabs.update(session.tabId, { active: true }).catch(() => undefined)
      }
      return
    }
    if (message.type !== 'command') return
    try {
      const result = await handle(port, String(message.op), message.args || {})
      port.postMessage({ type: 'result', id: message.id, ok: true, result: { ...result, url: run?.port === port && run.mode === 'agent' ? run.lastUrl : undefined, closed: run?.port !== port } })
    } catch (error) {
      port.postMessage({ type: 'result', id: message.id, ok: false, error: String(error?.message || error).slice(0, 200), result: { privateRequired: error instanceof PrivateStep, closed: run?.port !== port } })
    }
  })
  port.onDisconnect.addListener(() => { if (run?.port === port) return release(run) })
})

// Outside redirects belong to the customer. Never navigate back or relay a private URL.
chrome.tabs.onUpdated.addListener((tabId, change) => {
  if (!run || tabId !== run.tabId || !change.url || run.mode === 'private') return
  if (partnerHost(change.url) === run.host) run.lastUrl = visibleAddress(change.url)
  else void pause(run, true).catch(() => undefined)
})

function closed(keepTab = false) {
  if (!run) return
  const ending = run
  void release(ending, keepTab)
  try { ending.port.postMessage({ type: 'closed' }) } catch { /* The Studio page is gone. */ }
}
chrome.tabs.onRemoved.addListener(tabId => { if (run && tabId === run.tabId) closed(true) })
chrome.debugger.onDetach.addListener(source => { if (run?.attached && source.tabId === run.tabId) closed(true) })
