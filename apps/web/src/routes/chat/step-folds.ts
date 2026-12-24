// What the person opened or closed in the work of a reply (RT.U1-37): runs of thoughts and steps, and each one of them. It
// is kept for as long as Score is open in this window, so it outlives the streamed reply and a visit to another chat.
// Everything is kept by the part it belongs to (`<message>/<part>`): a run has no name of its own, it grows and can split.

type Choice = { open: boolean; at: number }

const runs = new Map<string, Choice>()
const steps = new Map<string, boolean>()
const listeners = new Set<() => void>()
let at = 0
const changed = () => listeners.forEach((listener) => listener())
const choose = (members: readonly string[], open: boolean) => {
  at += 1
  for (const key of members) runs.set(key, { open, at })
}

export const stepFolds = {
  subscribe(listener: () => void) {
    listeners.add(listener)
    return () => void listeners.delete(listener)
  },
  /** The newest choice for any of the run's members; undefined when the person made none. */
  run(members: readonly string[]): boolean | undefined {
    let newest: Choice | undefined
    for (const key of members) {
      const choice = runs.get(key)
      if (choice && choice.at > (newest?.at ?? 0)) newest = choice
    }
    return newest?.open
  },
  setRun(members: readonly string[], open: boolean) {
    choose(members, open)
    changed()
  },
  /** The person is in it: from here on it doesn't fold by itself. */
  hold(members: readonly string[]) {
    if (stepFolds.run(members) === undefined) stepFolds.setRun(members, true)
  },
  step: (key: string) => steps.get(key) ?? false,
  /** `member`: the thought or step of the run that it is, or is inside of. */
  setStep(key: string, open: boolean, member: string) {
    steps.set(key, open)
    choose([member], true)
    changed()
  },
  /** "Expand all" and "Collapse all" of an open run. */
  setSteps(keys: readonly string[], open: boolean) {
    for (const key of keys) steps.set(key, open)
    changed()
  },
}
