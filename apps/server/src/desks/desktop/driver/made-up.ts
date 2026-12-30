import type { DriverKeeper, DriverState } from './keeper.ts'

// The keeper of a Score that gets no driver: in fake mode one that needs no network, elsewhere one that says why.

/** About as many as the real one, whose pin stays with those that fetch it. */
const BYTES = 31_000_000
const nothing = () => Promise.resolve()
const removeNothing: DriverKeeper['remove'] = async (off) => off?.()

/** Fake mode: it is there from the start; removed, it can be got again in a moment. */
export function fakeDriver(ms = 1500): DriverKeeper {
  const ready: DriverState = { state: 'ready', reason: null, got: 0 }
  const none: DriverState = { state: 'not_set_up', reason: null, got: 0 }
  let state: DriverState = ready
  let timer: NodeJS.Timeout | undefined
  let since = 0
  const got = () => Math.floor(BYTES * Math.min(1, (Date.now() - since) / ms))
  return {
    now: () => (state.state === 'downloading' ? { ...state, got: got() } : state),
    problem: () => (state === ready ? null : 'The Linux desktop isn’t set up.'),
    fetch() {
      if (state !== none) return
      since = Date.now()
      state = { state: 'downloading', reason: null, got: 0 }
      timer = setTimeout(() => (state = ready), ms).unref()
    },
    async remove(off) {
      clearTimeout(timer)
      state = none
      await off?.()
    },
    give: () => Promise.reject(new Error('Nothing is started in fake mode')),
    close() {
      clearTimeout(timer)
      return Promise.resolve()
    },
  }
}

export const noDriver = (reason: string): DriverKeeper => ({
  now: () => ({ state: 'failed', reason, short: reason, got: 0 }),
  ...{ problem: () => reason, fetch: () => undefined, remove: removeNothing, close: nothing },
  give: () => Promise.reject(new Error(reason)),
})
