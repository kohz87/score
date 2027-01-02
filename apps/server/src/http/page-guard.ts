/**
 * RT.U1-17: what a browser has no policy for, closed by a script of Score's own that runs before the first script of a
 * page. A policy forbids the page to load anything; it says nothing of WebRTC, and a frame that the page writes itself
 * (`srcdoc`) starts with fresh constructors. So: no WebRTC, and no way to make a frame or a `<link>`.
 * - Text that becomes elements goes through the page's one Trusted Types policy, which the browser enforces and only Score
 *   can make (`trusted-types default`, page-view.ts). Without Trusted Types nothing would: the page's scripts stay off.
 * - What makes elements without text is replaced.
 * - Everything is taken before the page can change it: the page may replace `String.prototype.replace` and the like.
 */

/** Tags that become one that does nothing, with or without a prefix. A `<link>` opens connections ahead of time. */
const tag = (names: string): string => `<(/?(?:[^\\s<>/:]*:)?)(?:${names})(?=[\\s/>])`
const LINK = tag('link')
/** They hold a page. */
const FRAMES = 'i?frame|fencedframe|portal'
const FRAME = tag(FRAMES)
/** An XML text could hold such a tag under a name of its own. */
const ENTITY = '<!ENTITY'

/** The same words, by the server for the file as it is and by the guard for what its scripts write. */
export const quiet = (page: string): string =>
  page
    .replace(new RegExp(LINK, 'gi'), '<$1meta')
    .replace(new RegExp(FRAME, 'gi'), '<$1object')
    .replace(new RegExp(ENTITY, 'gi'), '<!entity-')

/** Said on the page itself, by the script that finds it out. */
export const NOT_CONTAINED =
  'This browser can’t keep the scripts of a page from the network, so they are off here.'

export const PAGE_GUARD = `(() => {
  'use strict'
  const { apply } = Reflect
  const doc = document
  // Whether the page still runs is asked through a channel from Score's own window (page-pulse.ts); the page hears nothing of it.
  addEventListener('message', (event) => {
    if (event.source !== top || event.ports.length !== 1) return
    event.stopImmediatePropagation()
    const [port] = event.ports
    port.onmessage = () => port.postMessage(null)
    tells = port
    if (moved) port.postMessage('moved')
  }, true)
  let tells = null
  let moved = false
  const lock = () => {
    const meta = doc.createElement('meta')
    meta.httpEquiv = 'Content-Security-Policy'
    meta.content = "script-src 'none'"
    doc.head.append(meta)
    doc.addEventListener('DOMContentLoaded', () => {
      const note = doc.createElement('p')
      note.textContent = ${JSON.stringify(NOT_CONTAINED)}
      doc.body.prepend(note)
    })
  }
  try {
    const { exec } = RegExp.prototype
    const { replace } = String.prototype
    const swap = RegExp.prototype[Symbol.replace]
    // Its own copies of what a replacement looks up on it.
    const pinned = (source, flags) => {
      const pattern = new RegExp(source, flags)
      for (const [key, value] of [
        ['exec', exec], [Symbol.replace, swap], ['flags', flags], ['global', flags === 'gi'], ['unicode', false],
      ])
        Object.defineProperty(pattern, key, { value })
      return pattern
    }
    const LINK = pinned(${JSON.stringify(LINK)}, 'gi')
    const FRAME = pinned(${JSON.stringify(FRAME)}, 'gi')
    const ENTITY = pinned(${JSON.stringify(ENTITY)}, 'gi')
    const HALF = pinned('<[^\\\\s>]*$', '')
    const LINK_NAME = pinned('^(?:[^:]*:)?link$', 'i')
    const FRAME_NAME = pinned(${JSON.stringify(`^(?:[^:]*:)?(?:${FRAMES})$`)}, 'i')
    const WRITE = pinned('^Document write', '')
    const SCRIPT = pinned('^(?:(?:HTML|SVG)ScriptElement |Element on)', '')
    const has = (pattern, text) => apply(exec, pattern, [text]) !== null
    const swapped = (text, pattern, word) => apply(replace, text, [pattern, word])
    const quiet = (text) => swapped(swapped(swapped(text, LINK, '<$1meta'), FRAME, '<$1object'), ENTITY, '<!entity-')
    const name = (text) => (has(LINK_NAME, text) ? 'meta' : has(FRAME_NAME, text) ? 'object' : text)

    trustedTypes.createPolicy('default', {
      // A tag begun in one write and ended in the next would be seen by neither.
      createHTML: (text, _, sink) => quiet(has(WRITE, sink) ? swapped(text, HALF, '') : text),
      // Not for an address with a script in it: its answer can be a new page, with fresh constructors.
      createScript: (text, _, sink) => (has(SCRIPT, sink) ? text : ''),
      createScriptURL: (text) => text,
    })

    const change = (holder, key, make) => {
      const old = holder?.[key]
      if (typeof old === 'function')
        Object.defineProperty(holder, key, {
          value: make(old), writable: true, configurable: true, enumerable: true,
        })
    }
    change(Document.prototype, 'createElement', (old) => function createElement(tag, options) {
      return apply(old, this, [name(\`\${tag}\`), options])
    })
    change(Document.prototype, 'createElementNS', (old) => function createElementNS(space, tag, options) {
      return apply(old, this, [space, name(\`\${tag}\`), options])
    })
    change(DOMImplementation.prototype, 'createDocument', (old) => function createDocument(space, tag, type = null) {
      return apply(old, this, [space, tag === null ? null : name(\`\${tag}\`), type])
    })
    // An element of one's own that extends a link or a frame is one.
    change(CustomElementRegistry.prototype, 'define', (old) => function define(tag, maker) {
      return apply(old, this, [tag, maker])
    })
    // These take text past the policy, because they leave scripts out; a link isn't one.
    for (const holder of [Element.prototype, ShadowRoot.prototype, Document])
      for (const key of Object.getOwnPropertyNames(holder)) {
        if (/^stream.*HTML/.test(key)) delete holder[key]
        else if (/^(?!get|insertAdjacent).*HTML$/.test(key) && !/^(?:inner|outer)HTML$/.test(key))
          change(holder, key, (old) => function (text, ...rest) {
            return apply(old, this, [quiet(\`\${text}\`), ...rest])
          })
      }

    // A page that nobody pressed may not take the keyboard, and never moves what is around it (decision 284): the browser lets a
    // closed frame do both.
    const touch = navigator.userActivation
    const touched = Object.getOwnPropertyDescriptor(UserActivation.prototype, 'hasBeenActive').get
    const calm = (old) => function (...rest) {
      if (apply(touched, touch, [])) return apply(old, this, rest)
    }
    for (const holder of [HTMLElement.prototype, SVGElement.prototype, MathMLElement.prototype, window])
      change(holder, 'focus', calm)
    change(window, 'find', () => () => false)
    change(Document.prototype, 'execCommand', calm)
    for (const [holder, ...keys] of [
      [HTMLInputElement.prototype, 'select'], [HTMLTextAreaElement.prototype, 'select'],
      [HTMLDialogElement.prototype, 'show', 'showModal'],
      [HTMLElement.prototype, 'showPopover', 'togglePopover'],
    ])
      for (const key of keys) change(holder, key, calm)
    // Scrolls the page itself and nothing around it.
    const { scrollIntoView } = Element.prototype
    const into = (how) => {
      const given = how !== null && typeof how === 'object' ? how : { block: how === false ? 'end' : 'start' }
      return { block: given.block, inline: given.inline, behavior: given.behavior, container: 'nearest' }
    }
    for (const key of ['scrollIntoView', 'scrollIntoViewIfNeeded'])
      change(Element.prototype, key, () => function (how) {
        return apply(scrollIntoView, this, [into(how)])
      })
    // To a place in itself by its address (#there) the browser scrolls everything around the page too, and nothing here can stop it:
    // Score is told, and puts the chat back.
    const { querySelector } = Document.prototype
    addEventListener('hashchange', () => {
      if (apply(touched, touch, []) || !apply(querySelector, doc, [':target'])) return
      moved = true
      if (tells) tells.postMessage('moved')
    }, true)
    // What a script clicks is told to the page's own handlers and does nothing else: a label would take the keyboard too.
    addEventListener('click', (event) => {
      if (!event.isTrusted && !apply(touched, touch, [])) event.preventDefault()
    }, true)

    for (const key of Object.getOwnPropertyNames(window))
      if (/^(?:webkit|moz)?RTC|^XSLTProcessor$/.test(key) && !delete window[key]) throw new Error(key)
    doc.currentScript.remove()
  } catch {
    lock()
  }
})()`
