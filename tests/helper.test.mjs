import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from 'node:vm'

const worker = await readFile(new URL('../extension/background.js', import.meta.url), 'utf8')

function event() {
  const listeners = []
  return { addListener: listener => listeners.push(listener), fire: (...args) => Promise.all(listeners.map(listener => listener(...args))) }
}

function studio() {
  const windows = new Set([7])
  const tabs = new Map([[10, { id: 10, windowId: 7, active: true }], [11, { id: 11, windowId: 7, active: false }]])
  const connect = event(), removed = event(), detached = event()
  let next = 12
  const chrome = {
    windows: {
      create: async () => { windows.add(8); return { id: 8, tabs: [await chrome.tabs.create({ windowId: 8, active: true })] } },
    },
    tabs: {
      create: async options => { const tab = { ...options, id: next++, status: 'complete' }; tabs.set(tab.id, tab); return tab },
      get: async id => tabs.get(id),
      update: async (id, options) => Object.assign(tabs.get(id), options),
      remove: async id => { tabs.delete(id); await removed.fire(id) },
      onUpdated: event(), onRemoved: removed,
    },
    debugger: { attach: async () => {}, sendCommand: async () => ({}), detach: source => detached.fire(source), onDetach: detached },
    runtime: { onConnect: connect },
  }
  vm.runInNewContext(worker, { chrome, navigator: { userAgent: 'Chrome' }, URL, setTimeout: queueMicrotask, setInterval: () => 1, clearInterval() {} })
  async function port() {
    const replies = []
    const connection = { name: 'studio', sender: { tab: tabs.get(10) }, onMessage: event(), onDisconnect: event(), postMessage: reply => replies.push(reply) }
    await connect.fire(connection)
    return {
      async call(op, args = {}) { await connection.onMessage.fire({ type: 'command', op, args, id: 1 }); return replies.at(-1) },
      focus: () => connection.onMessage.fire({ type: 'local', op: 'focus' }),
      stop: () => connection.onMessage.fire({ type: 'local', op: 'stop' }),
      disconnect: () => connection.onDisconnect.fire(),
    }
  }
  return { windows, tabs, port }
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

test('takeover activates the existing tab once, stops input and leaves the tab with its customer', async () => {
  const browser = studio(), owner = await browser.port()
  await owner.call('open', { url: 'https://m.uber.com/' })
  await owner.focus()
  assert.equal(browser.windows.size, 1)
  assert.equal(browser.tabs.get(12).active, true)
  assert.equal((await owner.call('click', { x: 10, y: 10 })).ok, false)
  await owner.stop()
  await owner.disconnect()
  assert.equal(browser.tabs.has(12), true)
})