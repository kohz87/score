import fc from 'fast-check'
import { expect, test } from 'vitest'
import { timeAgo } from './knowledge-paths.ts'

// EG.8: "time ago" is monotone in the age, never negative, and says nothing for a date it cannot read.
const NOW = Date.parse('2026-12-07T00:00:00.000Z')
const ago = (seconds: number) => new Date(NOW - seconds * 1000).toISOString()
const rank = (text: string) => {
  const n = parseInt(text, 10) || 0
  return text === 'just now'
    ? 0
    : text.endsWith('min ago')
      ? n * 60
      : text.endsWith(' h ago')
        ? n * 3600
        : n * 86400
}

test('every whole second of age from 0 to 3 days has one of the four shapes', () => {
  for (let s = 0; s <= 3 * 86400; s += 1)
    expect(timeAgo(ago(s), NOW), String(s)).toMatch(/^(just now|\d+ min ago|\d+ h ago|\d+ d ago)$/)
})

test('the age shown never decreases as the true age grows (property-tested)', () => {
  fc.assert(
    fc.property(fc.nat(10_000_000), fc.nat(1_000_000), (age, extra) => {
      expect(rank(timeAgo(ago(age + extra), NOW))).toBeGreaterThanOrEqual(
        rank(timeAgo(ago(age), NOW)),
      )
    }),
    { numRuns: 300 },
  )
})

test('the minutes and hours shown never reach their unit above (no "60 min ago", no "24 h ago")', () => {
  for (let s = 0; s <= 3 * 86400; s += 1)
    expect(timeAgo(ago(s), NOW), String(s)).not.toMatch(/^(60 min|24 h) ago$/)
})

test('a time in the future reads as just now, and an unreadable one as empty', () => {
  expect(timeAgo(ago(-5000), NOW)).toBe('just now')
  for (const bad of ['', 'yesterday', 'NaN']) expect(timeAgo(bad, NOW)).toBe('')
})
