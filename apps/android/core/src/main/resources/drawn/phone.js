/* global window, document, parent, innerHeight, Document, HTMLInputElement, HTMLSelectElement */
;(() => {
  'use strict'
  // What a page could do on a phone and not in a browser window: a list to choose from opens a window of Android, and a copy lands beside
  // what the person copied. Runs after Score's guard, which leaves no way to a fresh document with its own copies of these.
  const { apply } = Reflect
  const stop = Event.prototype.preventDefault
  const slider = (at) => at instanceof HTMLInputElement && at.type === 'range'
  const never = (event) => {
    if (!slider(event.composedPath()[0])) apply(stop, event, [])
  }
  const keys = (event) => {
    const at = event.composedPath()[0]
    if (
      at instanceof HTMLSelectElement ||
      (at instanceof HTMLInputElement && !slider(at) && at.type !== 'button')
    )
      apply(stop, event, [])
  }
  // First of all listeners, on the outermost target: nothing of the page comes before it.
  window.addEventListener('mousedown', never, true)
  window.addEventListener('keydown', keys, true)
  delete Document.prototype.execCommand
  for (const key of ['clipboard', 'share', 'canShare', 'vibrate', 'credentials', 'wakeLock'])
    delete Navigator.prototype[key]
  // The app asks whether the page goes on below, so that a finger on it moves the page or the chat.
  const around = parent
  const tell = around.postMessage.bind(around)
  window.addEventListener(
    'message',
    (event) => {
      if (event.source !== around || event.data !== 'room?') return
      event.stopImmediatePropagation()
      const page = document.scrollingElement
      tell(page !== null && page.scrollHeight > innerHeight + 24 ? 'goes on' : 'whole', '*')
    },
    true,
  )
  document.currentScript.remove()
})()
