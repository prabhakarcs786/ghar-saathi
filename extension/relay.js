// Runs on the GharSaathi Studio page only: passes Saathi's requests to the helper and its replies and live frames back.
const VERSION = chrome.runtime.getManifest().version
let port = null

const toPage = message => window.postMessage({ source: 'gharsaathi-tab-helper', helperId: chrome.runtime.id, ...message }, window.location.origin)

function channel() {
  if (!port) {
    port = chrome.runtime.connect({ name: 'studio' })
    port.onMessage.addListener(toPage)
    port.onDisconnect.addListener(() => { port = null; toPage({ type: 'closed' }) })
  }
  return port
}

window.addEventListener('message', event => {
  const data = event.data
  if (event.source !== window || !data || data.source !== 'gharsaathi-tab-studio') return
  if (data.type === 'ping') { toPage({ type: 'ready', version: VERSION }); return }
  if (data.helperId === chrome.runtime.id && (data.type === 'command' || data.type === 'local')) channel().postMessage({ type: data.type, id: data.id, op: data.op, args: data.args })
})

toPage({ type: 'ready', version: VERSION })
