import type { CodingQuota } from '@score/contract'
import { describe, expect, it } from 'vitest'
import { belowFloor } from '../../src/runtimes/coding/quota-floor.ts'

const NOW = Date.parse('2026-10-17T10:00:00Z')
const FUTURE = '2026-10-17T13:40:00.000Z'
const PAST = '2026-10-17T09:00:00.000Z'

const reading = (windows: CodingQuota['windows']): CodingQuota => ({
  ...{ runtime: 'claude-code', source: 'turn' },
  ...{ seenAt: '2026-10-17T09:59:00.000Z', windows },
})

describe('belowFloor', () => {
  it('is null without a reading, and with floor 0', () => {
    expect(belowFloor(null, 10, NOW)).toBeNull()
    expect(belowFloor(undefined, 10, NOW)).toBeNull()
    const low = reading([{ name: '5 hours', usedPercent: 99, resetsAt: FUTURE }])
    expect(belowFloor(low, 0, NOW)).toBeNull()
  })

  it('finds a window with less than the floor left and a reset ahead', () => {
    const low = reading([
      { name: '5 hours', usedPercent: 94, resetsAt: FUTURE },
      { name: 'week', usedPercent: 20, resetsAt: FUTURE },
    ])
    expect(belowFloor(low, 10, NOW)).toEqual({
      window: '5 hours',
      leftPercent: 6,
      resetsAt: FUTURE,
    })
  })

  it('treats exactly the floor as fine, and picks the lowest window', () => {
    const edge = reading([{ name: '5 hours', usedPercent: 90, resetsAt: FUTURE }])
    expect(belowFloor(edge, 10, NOW)).toBeNull()
    const two = reading([
      { name: '5 hours', usedPercent: 95, resetsAt: FUTURE },
      { name: 'week', usedPercent: 98, resetsAt: FUTURE },
    ])
    expect(belowFloor(two, 10, NOW)?.window).toBe('week')
  })

  it('never counts an unknown share, an unknown reset or a reset that has passed', () => {
    expect(
      belowFloor(reading([{ name: '5 hours', usedPercent: null, resetsAt: FUTURE }]), 10, NOW),
    ).toBeNull()
    expect(
      belowFloor(reading([{ name: '5 hours', usedPercent: 99, resetsAt: null }]), 10, NOW),
    ).toBeNull()
    expect(
      belowFloor(reading([{ name: '5 hours', usedPercent: 99, resetsAt: PAST }]), 10, NOW),
    ).toBeNull()
    expect(belowFloor(reading([]), 10, NOW)).toBeNull()
  })
})
