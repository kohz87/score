/* global window, document, parent, innerHeight, Document, Element, HTMLInputElement, HTMLSelectElement, ShadowRoot */
;(() => {
  'use strict'
  // What a page could do on a phone and not in a browser window: a list, a date, a colour or a file opens a window of Android over the
  // app, and a copy lands beside what the person copied. Runs after Score's guard, which leaves no way to a fresh document with its own
  // copies of these. Whatever a listener uses is taken here, before the page can put its own in the place.
  const { apply } = Reflect
  const { preventDefault, stopImmediatePropagation, composedPath } = Event.prototype
  const { attachShadow, insertAdjacentHTML } = Element.prototype
  const { addEventListener } = EventTarget.prototype
  const reader = (kind, name) => {
    const { get } = Object.getOwnPropertyDescriptor(kind.prototype, name)
    return (at) => {
      try {
        return apply(get, at, [])
      } catch {
        return null
      }
    }
  }
  const typeOf = reader(HTMLInputElement, 'type')
  const isList = reader(HTMLSelectElement, 'type')
  const scriptOf = reader(Document, 'currentScript')
  const WINDOWS = ['date', 'time', 'datetime-local', 'month', 'week', 'color', 'file']
  const opens = { __proto__: null }
  for (const type of WINDOWS) opens[type] = true

  const stop = (event) => apply(preventDefault, event, [])
  const first = (event) => apply(composedPath, event, [])[0]
  const rules = {
    __proto__: null,
    mousedown: (event) => {
      if (typeOf(first(event)) !== 'range') stop(event)
    },
    keydown: (event) => {
      const at = first(event)
      const type = typeOf(at)
      if (isList(at) !== null || (type !== null && type !== 'range' && type !== 'button'))
        stop(event)
    },
    // A press on the label of one comes here too, as a click on what it belongs to.
    click: (event) => {
      const at = first(event)
      if (isList(at) !== null || opens[typeOf(at)]) stop(event)
    },
  }
  // First of all listeners, on the outermost target: nothing of the page comes before it.
  const guard = (target) => {
    for (const name in rules) apply(addEventListener, target, [name, rules[name], true])
  }
  guard(window)
  // An event may end at the edge of a shadow root, so each has its own.
  Element.prototype.attachShadow = function (how) {
    const root = apply(attachShadow, this, [{ ...how, mode: 'open', clonable: false }])
    guard(root)
    return root
  }
  for (const holder of [Element.prototype, ShadowRoot.prototype]) delete holder.setHTMLUnsafe
  delete Document.parseHTMLUnsafe
  for (const kind of [HTMLInputElement, HTMLSelectElement]) delete kind.prototype.showPicker

  // A document that is opened anew forgets its listeners, and these with them. So what is written is put where it would stand.
  const write = (end) =>
    function (...parts) {
      let text = ''
      for (const part of parts) text += part
      const script = scriptOf(this)
      if (script !== null && script.isConnected)
        apply(insertAdjacentHTML, script, ['beforebegin', text + end])
      else if (this.body) apply(insertAdjacentHTML, this.body, ['beforeend', text + end])
    }
  Document.prototype.write = write('')
  Document.prototype.writeln = write('\n')
  Document.prototype.open = function () {
    return this
  }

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
      apply(stopImmediatePropagation, event, [])
      const page = document.scrollingElement
      tell(page !== null && page.scrollHeight > innerHeight + 24 ? 'goes on' : 'whole', '*')
    },
    true,
  )
  document.currentScript.remove()
})()
