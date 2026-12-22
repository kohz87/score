// The limits of a turn with tools (RT-runtime.md 3.2 and 7), in one place so that two files can't disagree.

export const MAX_STEPS = 50
export const MAX_CALLS_PER_STEP = 16

export const SHELL_TIMEOUT_MS = 120_000
export const SHELL_TIMEOUT_MAX_MS = 600_000

/** What the model gets back of one call. */
export const RESULT_MAX_BYTES = 65_536
/** What a card can show. A call that is longer never becomes a card. */
export const CARD_MAX_BYTES = 2048
export const ARGUMENTS_MAX_BYTES = 262_144

export const APPROVAL_WAIT_MS = 3_600_000

export const WEB_MAX_BYTES = 5_000_000
export const WEB_TIMEOUT_MS = 30_000
