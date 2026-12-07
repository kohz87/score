import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import { formatBytes as formatKnowledgeBytes } from '../knowledge/knowledge-files.ts'
import { formatBytes as formatImageBytes } from '../knowledge/knowledge-images.ts'
import { formatSize } from './attachments.ts'
import { speedLine, formatRate, formatTtft } from './speed-format.ts'
import { formatElapsed } from './stall.ts'

// EG.8: the rules these formatters assume. A byte count is shown in the largest unit that keeps the number under 1024.
const formatters = { formatSize, formatKnowledgeBytes, formatImageBytes }
const SIZE = /^(\d+) B$|^(\d+) KB$|^(\d+\.\d) MB$/

describe.each(Object.entries(formatters))('%s', (_name, format) => {
  test('every size from 0 to 3000 bytes has one of the three shapes', () => {
    for (let bytes = 0; bytes <= 3000; bytes++) expect(format(bytes), String(bytes)).toMatch(SIZE)
  })

  test('the unit never gets smaller as the size grows (exhaustive across both unit boundaries)', () => {
    const rank = (text: string) => (text.endsWith(' MB') ? 2 : text.endsWith(' KB') ? 1 : 0)
    let previous = 0
    for (const bytes of [
      ...Array.from({ length: 2100 }, (_, i) => i),
      ...Array.from({ length: 2100 }, (_, i) => 1024 * 1024 - 1050 + i),
    ]) {
      const unit = rank(format(bytes))
      if (bytes === 1024 * 1024 - 1050) previous = 0
      expect(unit, String(bytes)).toBeGreaterThanOrEqual(previous)
      previous = unit
    }
  })

  test('the number in front of a KB unit stays below 1024 (the unit was chosen to keep it small)', () => {
    const tooBig: number[] = []
    for (let bytes = 1024; bytes < 1024 * 1024; bytes++) {
      const text = format(bytes)
      const kb = /^(\d+) KB$/.exec(text)?.[1]
      if (kb === undefined ? !text.endsWith(' MB') : Number(kb) >= 1024) tooBig.push(bytes)
    }
    expect(tooBig).toEqual([])
  })

  test('is non-decreasing in its numeric value within a unit (property-tested)', () => {
    fc.assert(
      fc.property(fc.nat(2_000_000_000), fc.nat(10_000), (bytes, extra) => {
        const value = (text: string) =>
          parseFloat(text) * (text.endsWith('MB') ? 1024 : text.endsWith('KB') ? 1 : 1 / 1024)
        expect(value(format(bytes + extra))).toBeGreaterThanOrEqual(value(format(bytes)))
      }),
      { numRuns: 200 },
    )
  })
})

describe('the three byte formatters agree', () => {
  test('on every size from 0 to 2 097 152 (both unit boundaries included)', () => {
    for (let bytes = 0; bytes <= 2 * 1024 * 1024; bytes++) {
      const expected = formatSize(bytes)
      if (formatKnowledgeBytes(bytes) !== expected || formatImageBytes(bytes) !== expected)
        expect([formatKnowledgeBytes(bytes), formatImageBytes(bytes)], String(bytes)).toEqual([
          expected,
          expected,
        ])
    }
  })
})

describe('formatElapsed', () => {
  test('never shows seconds of 60 or more, and a whole-minute span has no seconds part', () => {
    for (let ms = 0; ms <= 7_300_000; ms += 250) {
      const text = formatElapsed(ms)
      expect(text, String(ms)).toMatch(/^(\d+ min( \d+ s)?|\d+ s)$/)
      const seconds = /(\d+) s$/.exec(text)?.[1]
      if (seconds !== undefined) expect(Number(seconds)).toBeLessThan(60)
    }
  })

  test('is non-decreasing (property-tested over the shown seconds)', () => {
    const shown = (text: string) => {
      const minutes = Number(/(\d+) min/.exec(text)?.[1] ?? 0)
      const seconds = Number(/(\d+) s/.exec(text)?.[1] ?? 0)
      return minutes * 60 + seconds
    }
    fc.assert(
      fc.property(fc.nat(10_000_000), fc.nat(100_000), (ms, extra) => {
        expect(shown(formatElapsed(ms + extra))).toBeGreaterThanOrEqual(shown(formatElapsed(ms)))
      }),
      { numRuns: 200 },
    )
  })
})

describe('speed formatting', () => {
  test('formatTtft switches unit at 1 s without showing "1000 ms" (exhaustive over every whole millisecond to 3 s)', () => {
    for (let ms = 0; ms <= 3000; ms++) {
      const text = formatTtft(ms)
      expect(text, String(ms)).toMatch(/^\d+ ms$|^\d+\.\d s$/)
      expect(text).not.toBe('1000 ms')
    }
  })

  test('formatTtft never shows "1000 ms" for a fractional millisecond either', () => {
    const bad: number[] = []
    for (let ms = 999; ms < 1000; ms += 0.01) if (formatTtft(ms) === '1000 ms') bad.push(ms)
    expect(bad).toEqual([])
  })

  test('formatRate keeps one decimal below 10 and none from 10', () => {
    fc.assert(
      fc.property(fc.double({ min: 0, max: 5000, noNaN: true }), (rate) => {
        const text = formatRate(rate)
        expect(text).toMatch(rate < 10 ? /^\d+\.\d$/ : /^\d+$/)
      }),
      { numRuns: 300 },
    )
  })

  test('the token count is plural except for exactly one', () => {
    for (const count of [0, 1, 2, 1000, 1240]) {
      const line = speedLine({ ttftMs: null, tokensPerSecond: null, outputTokens: count })!
      expect(line.endsWith(count === 1 ? ' token' : ' tokens'), line).toBe(true)
    }
    expect(speedLine({ ttftMs: null, tokensPerSecond: null, outputTokens: null })).toBeNull()
    expect(speedLine(null)).toBeNull()
  })
})
