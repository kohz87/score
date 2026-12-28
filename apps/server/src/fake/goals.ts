import type { GoalServices } from '../domain/goals/seam.ts'

/** Fake mode drafts a goal at once and by itself. It has no runner: nothing here works on one. */
export const madeUpGoals: GoalServices = {
  drafter: {
    draft: ({ text }) =>
      Promise.resolve(
        JSON.stringify({
          goal: `${text.trim()}\n\nWork in small steps. Look at the result yourself before you say that a step is done.`,
          doneWhen: ['Everything named above is there.', 'Nothing that worked before is broken.'],
        }),
      ),
  },
}
