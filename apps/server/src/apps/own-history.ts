/**
 * U3-9g: part of Score's own script (own-script.ts). An app keeps its own history, so that it adds no entry to the tab's and
 * the browser's Back leaves it at once. `pushState` takes the place of the one entry the frame has; `history.back()` moves in a
 * list kept here, with the events an app waits for. A change of `location.hash` can't be stopped: the entries it made are
 * gone back over right away, and the address is set again in place. The browser refuses a sandboxed frame every step out of
 * itself, so going back too far does nothing.
 */
export const OWN_HISTORY = `(() => {
  const own = History.prototype
  const { replaceState, go } = own
  const { apply } = Reflect
  const getter = (name) => Object.getOwnPropertyDescriptor(own, name).get
  const stateNow = getter('state')
  const MARK = 'score:' + Math.random()
  const marked = (state) => state !== null && typeof state === 'object' && state.mark === MARK
  let list = [{ state: null, url: location.href }]
  let at = 0
  const put = (state, url) => {
    apply(replaceState, history, [{ mark: MARK, state }, '', url])
    return { state, url: location.href }
  }
  const add = (one) => {
    list = [...list.slice(0, at + 1), one].slice(-50)
    at = list.length - 1
  }

  let extra = 0
  let timer = 0
  let ours = false
  // The browser tells of our own steps too, a little later: the app isn't to hear of them.
  const swallow = []
  const settle = () => {
    clearTimeout(timer)
    timer = extra = 0
    const { state, url } = list[at]
    // As a step to the place, so that :target styles and the scrolling follow it. The page has no address but this part.
    const place = url.indexOf('#')
    if (location.href !== url && place >= 0) {
      swallow.push(url)
      ours = true
      location.replace(url.slice(place))
      ours = false
    }
    put(state, url)
  }
  const goBack = (steps) => {
    if (steps === 0) return settle()
    apply(go, history, [-steps])
    // Refused: one of them had replaced the entry instead of adding one.
    timer = setTimeout(goBack, 300, steps - 1)
  }
  addEventListener('popstate', (event) => {
    if (!event.isTrusted) return
    if (ours) return event.stopImmediatePropagation()
    if (marked(event.state)) {
      event.stopImmediatePropagation()
      if (location.href !== list[at].url) swallow.push(location.href)
      clearTimeout(timer)
      // Once the browser is done with this step: it marks the target of the old address after telling of it.
      timer = setTimeout(settle, 0)
      return
    }
    add({ state: null, url: location.href })
    extra += 1
    if (timer === 0) timer = setTimeout(() => goBack(extra), 0)
  }, true)
  addEventListener('hashchange', (event) => {
    const mine = event.isTrusted ? swallow.indexOf(event.newURL) : -1
    if (mine < 0) return
    swallow.splice(0, mine + 1)
    event.stopImmediatePropagation()
  }, true)

  const step = (by) => {
    if (!list[at + by] || by === 0) return
    const from = list[at].url
    at += by
    const { state, url } = put(list[at].state, list[at].url)
    dispatchEvent(new PopStateEvent('popstate', { state }))
    if (from !== url) dispatchEvent(new HashChangeEvent('hashchange', { oldURL: from, newURL: url }))
  }
  Object.defineProperties(own, {
    pushState: { value: (state, _title, url) => add(put(state, url)) },
    replaceState: { value: (state, _title, url) => void (list[at] = put(state, url)) },
    go: { value: (by) => void setTimeout(step, 0, Math.trunc(by) || 0) },
    back: { value: () => void setTimeout(step, 0, -1) },
    forward: { value: () => void setTimeout(step, 0, 1) },
    length: { get: () => list.length },
    state: {
      get() {
        const state = apply(stateNow, history, [])
        return marked(state) ? state.state : state
      },
    },
  })
  history.scrollRestoration = 'manual'
  put(null, location.href)
})()`
