/** Policy, not protocol: how many units one installation may start per minute (unique names bypass systemd's own counters, §6b). */
export const LAUNCHES_PER_MINUTE = 30
/** What a launch beyond that is told. A goal waits a minute then and asks nobody (decision 244). */
export const TOO_FAST = 'Score is starting coding runs too quickly. Try again in a minute.'
