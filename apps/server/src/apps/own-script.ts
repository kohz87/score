import { OWN_HISTORY } from './own-history.ts'

/**
 * RT.U3-4: Score's own script in the page of an app, before every script of the app. It has the app's end of the channel, which
 * it takes only from `top`: two open apps can reach each other through `top.frames`, and neither may speak as Score. It
 * answers `ping` itself, so an app needs to know nothing of it, and gives the app `scoreApp` for everything else.
 * The app can change all of this afterwards, but only for itself: Score checks whatever comes (apps/web, app-messages.ts).
 */
export const OWN_SCRIPT = `(() => {
  'use strict'
  const heard = []
  const early = []
  let port = null
  const take = (event) => {
    if (event.source !== top || !event.ports[0]) return
    event.stopImmediatePropagation()
    removeEventListener('message', take, true)
    port = event.ports[0]
    port.onmessage = ({ data }) => {
      if (data.type === 'ping') return port.postMessage({ type: 'pong', n: data.n })
      for (const hear of [...heard])
        try {
          hear(data)
        } catch (error) {
          reportError(error)
        }
    }
    for (const message of early.splice(0)) port.postMessage(message)
  }
  addEventListener('message', take, true)
  globalThis.scoreApp = {
    listen(hear) {
      heard.push(hear)
    },
    send(message) {
      if (port) port.postMessage(message)
      else early.push(structuredClone(message))
    },
  }
  ;${OWN_HISTORY}
  document.currentScript.remove()
})()`
