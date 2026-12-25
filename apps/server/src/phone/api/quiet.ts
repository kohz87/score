import type { PhoneSettings } from '@score/contract'

// The quiet hours of a phone, in its own time zone. Pure.

export function isTimezone(name: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: name })
    return true
  } catch {
    return false
  }
}
/** From the minute it begins until the minute it ends, also over midnight. The same time twice: never. */
export function isQuiet({ quiet }: Pick<PhoneSettings, 'quiet'>, now: number): boolean {
  const { on, from, to, timezone } = quiet
  if (!on || from === to || !isTimezone(timezone)) return false
  const time = new Intl.DateTimeFormat('en-GB', {
    ...{ timeZone: timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' },
  }).format(now)
  return from < to ? time >= from && time < to : time >= from || time < to
}
