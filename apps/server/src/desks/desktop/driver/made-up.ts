import type { DriverKeeper, DriverState } from './keeper.ts'

// The keeper of a Score that gets no driver: in fake mode one that needs no network, elsewhere one that says why.

const nothing = () => Promise.resolve()

/** Fake mode: it is there from the start; removed, it can be got again in a moment. */
export function fakeDriver(ms = 1500): DriverKeeper {
  const ready: DriverState = { state: 'ready', reason: null, got: 0 }
  const none: DriverState = { state: 'not_set_up', reason: null, got: 0 }
  let state: DriverState = ready
  let timer: NodeJS.Timeout | undefined
  return {
    now: () => state,
    problem: () => (state === ready ? null : 'The Linux desktop isn’t set up.'),
    fetch() {
      if (state !== none) return
      state = { state: 'downloading', reason: null, got: 12_000_000 }
      timer = setTimeout(() => (state = ready), ms).unref()
    },
    remove() {
      clearTimeout(timer)
      state = none
      return Promise.resolve()
    },
    give: () => Promise.reject(new Error('Nothing is started in fake mode')),
    close() {
      clearTimeout(timer)
      return Promise.resolve()
    },
  }
}

export const noDriver = (reason: string): DriverKeeper => ({
  now: () => ({ state: 'failed', reason, got: 0 }),
  ...{ problem: () => reason, fetch: () => undefined, remove: nothing, close: nothing },
  give: () => Promise.reject(new Error(reason)),
})
