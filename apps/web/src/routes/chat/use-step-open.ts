import { useSyncExternalStore, type ToggleEvent } from 'react'
import { codeFolds } from './code-fold.ts'
import { askPlace } from './hold-place.ts'
import { stepFolds } from './step-folds.ts'

/** The third level: one thought or step of a run, open or not. */
export function useStepOpen(key: string, member = key) {
  const open = useSyncExternalStore(stepFolds.subscribe, () => stepFolds.step(key))
  const hit = useSyncExternalStore(codeFolds.subscribe, () => codeFolds.found(key) !== null)
  return {
    open,
    props: {
      open,
      'data-hit': hit || undefined,
      onToggle(event: ToggleEvent<HTMLDetailsElement>) {
        // The browser also tells of what Score opened itself; only what differs comes from the person.
        if (event.currentTarget.open === open) return
        stepFolds.setStep(key, event.currentTarget.open, member)
        askPlace(event.currentTarget)
      },
    },
  }
}
