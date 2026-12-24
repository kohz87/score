import { PAST_PROGRAMS, type CodingQuota, type PastProgram } from '@score/contract'
import { describe, expect, test } from 'vitest'
import { buildQuotaView } from '../../bold/quota/quota-model.ts'
import {
  freshQuota,
  missingText,
  leftExact,
  leftPercent,
  planLabel,
  primaryQuotaWindow,
  quotaBelowFloor,
  quotaReadLine,
  quotaReadSentence,
  quotaSummary,
  quotaTone,
  quotaUsageLines,
  shortWindow,
  windowTitle,
} from './quota-view.ts'
import { codingQuota, NOW, SEEN_AT, WEEK_DAY } from '../../bold/quota/quota-test-data.ts'

const windows = codingQuota().windows

test('the footer names its plan, takes the first 5-hour window and keeps the compact window words', () => {
  expect(planLabel('claude-code')).toBe('Claude plan')
  expect(planLabel('codex')).toBe('ChatGPT plan')
  for (const [program, name] of Object.entries(PAST_PROGRAMS))
    expect(planLabel(program as PastProgram)).toBe(name)
  expect(primaryQuotaWindow(codingQuota().windows)?.name).toBe('5 hours')
  expect(primaryQuotaWindow([windows[1]!])?.name).toBe('week')
  expect(leftPercent(windows[0]!)).toBe(62)
  expect(shortWindow(windows[0]!)).toBe('5 h')
  expect(shortWindow(windows[1]!)).toBe('week')
  expect(windowTitle(windows[1]!)).toBe('Week')
  expect(quotaSummary(codingQuota().windows)).toBe('62% 5 h · 80% week')
})

test('the bar is amber under 25% left, from the unrounded share; red is only the below-floor state', () => {
  expect(quotaTone(62)).toBe('ok')
  expect(quotaTone(25)).toBe('ok')
  expect(quotaTone(24.6)).toBe('low')
  expect(quotaTone(7)).toBe('low')
  expect(quotaTone(null)).toBe('ok')
  // 25.4% left shows as "25%" but is not under 25.
  expect(leftExact({ ...windows[0]!, usedPercent: 74.6 })).toBeCloseTo(25.4)
  expect(quotaTone(leftExact({ ...windows[0]!, usedPercent: 74.6 }))).toBe('ok')
  expect(leftExact({ ...windows[0]!, usedPercent: null })).toBeNull()
})

test('an unknown share is never read as a number: the primary window is the first known one', () => {
  const unknown = { ...windows[0]!, usedPercent: null }
  expect(primaryQuotaWindow([unknown, windows[1]!])?.name).toBe('week')
  expect(primaryQuotaWindow([unknown])).toBeNull()
  expect(quotaSummary([unknown, windows[1]!])).toBe('5 h not reported · 80% week')
  expect(quotaUsageLines(codingQuota([unknown]), NOW)).toEqual([
    '5 hours not reported · resets 5:40 am',
  ])
})

test('below-floor follows the guard: known, unexpired, and no floor at all is no floor', () => {
  const quota = codingQuota([
    { name: '5 hours', usedPercent: 93, resetsAt: '2026-10-16T06:00:00.000Z' },
    { name: 'week', usedPercent: 20, resetsAt: '2026-10-21T05:40:00.000Z' },
  ])
  expect(quotaBelowFloor(quota, 10, NOW)).toMatchObject({ leftPercent: 7 })
  expect(
    quotaBelowFloor(
      codingQuota([
        {
          name: '5 hours',
          usedPercent: 93,
          resetsAt: '2026-10-16T05:00:00.000Z',
        },
      ]),
      10,
      NOW,
    ),
  ).toBeNull()
  expect(quotaBelowFloor(quota, 0, NOW)).toBeNull()
})

test('the read sentence names the turn it was read after', () => {
  const quota = codingQuota()
  expect(quotaReadLine(quota, NOW)).toBe('read after the 5:05 am turn')
  expect(quotaReadSentence(quota, NOW)).toBe('Read after its 5:05 am turn.')
})

test('/usage lines keep each window name, share and reset', () => {
  expect(quotaUsageLines(codingQuota(), NOW)).toEqual([
    '5 hours 62% left · resets 5:40 am',
    `Week 80% left · resets ${WEEK_DAY}, 5:40 am`,
  ])
  expect(quotaUsageLines(codingQuota([], { seenAt: SEEN_AT }), NOW)).toEqual([])
})

// Owner's live check, 2026-11-12: a reading from Oct 28 still showed "7% left this week" weeks after both windows reset.
describe('a window that reset since it was read', () => {
  const read: CodingQuota = {
    runtime: 'claude-code',
    seenAt: '2026-10-28T10:34:45.645Z',
    source: 'turn',
    windows: [
      { name: '5 hours', usedPercent: 6, resetsAt: '2026-10-28T13:10:00.000Z' },
      { name: 'week', usedPercent: 93, resetsAt: '2026-10-31T03:00:00.000Z' },
    ],
  }
  const later = new Date('2026-11-12T05:00:00.000Z')

  test('loses its share and reset, and says it reset since the reading', () => {
    const fresh = freshQuota(read, later)
    for (const window of fresh.windows) {
      expect(leftPercent(window)).toBeNull()
      expect(window.resetsAt).toBeNull()
      expect(missingText(window)).toBe('reset since it was read')
    }
    expect(quotaUsageLines(read, later)).toEqual([
      '5 hours reset since it was read',
      'Week reset since it was read',
    ])
  })

  test('a window still before its reset keeps its share', () => {
    const before = new Date('2026-10-28T12:00:00.000Z')
    const fresh = freshQuota(read, before)
    expect(fresh.windows.map((window) => leftPercent(window))).toEqual([94, 7])
    expect(missingText(fresh.windows[0]!)).toBe('not reported')
  })

  test('the pill view shows no share and no floor warning for it', () => {
    const view = buildQuotaView({
      quota: read,
      failed: false,
      pending: false,
      floor: { kind: 'known', percent: 10 },
      now: later,
    })
    expect(view.below).toBeNull()
    expect(view.footer.every((window) => leftPercent(window) === null)).toBe(true)
  })
})
