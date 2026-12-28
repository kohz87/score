import { z } from 'zod'

/** What a message holds of a goal: only ids, so that no text of an agent can pass for a card. The goal itself says the rest. */
export const GOAL_PARTS = [
  // The card (decision 240).
  z.object({ kind: z.literal('goal'), goalId: z.string().min(1) }),
  // A round that is over, or, without a round, the end (decision 241). Only Score writes it.
  z.object({
    kind: z.literal('goal_note'),
    goalId: z.string().min(1),
    round: z.int().positive().nullable(),
  }),
] as const
