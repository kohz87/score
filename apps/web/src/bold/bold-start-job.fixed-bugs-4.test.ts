import fc from 'fast-check'
import { expect, test } from 'vitest'
import {
  SCHEDULES,
  deadlineIso,
  orchestrationTitleOf,
  scheduleLabel,
  scheduleValue,
  titleOf,
  triggerNameOf,
} from './bold-start-job.ts'

// 11.10c fix round 1 (2026-10-24): sending a schedule label made Hermes reject the routine; the deadline is the
// date and time the person typed, and a value that does not parse is no deadline.
test('every label people can pick is sent as the scheduler’s value, never as the words', () => {
  for (const { label, value } of SCHEDULES) {
    expect(scheduleValue(label)).toBe(value)
    expect(scheduleValue(label)).not.toBe(label)
    expect(scheduleLabel(value)).toBe(label)
  }
})

test('anything that is not one of the labels (cron, `every 2h`) passes through untouched, both ways', () => {
  const labels = SCHEDULES.map((s) => s.label as string)
  const values = SCHEDULES.map((s) => s.value as string)
  fc.assert(
    fc.property(fc.string({ maxLength: 30 }), (text) => {
      if (!labels.includes(text)) expect(scheduleValue(text)).toBe(text)
      if (!values.includes(text)) expect(scheduleLabel(text)).toBe(text)
    }),
  )
})

test('a datetime-local value is that exact moment as ISO, and anything unparseable is no deadline', () => {
  fc.assert(
    fc.property(
      fc.date({
        min: new Date('2000-01-01T00:00:00Z'),
        max: new Date('2099-12-31T23:59:00Z'),
        noInvalidDate: true,
      }),
      (date) => {
        const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
          .toISOString()
          .slice(0, 16)
        const got = deadlineIso(local)
        expect(got).toBeDefined()
        expect(new Date(got!).getTime()).toBe(new Date(local).getTime())
      },
    ),
  )
  for (const bad of ['', '   ', 'tomorrow', '2026-13-45T99:99', '12:30'])
    expect(deadlineIso(bad)).toBeUndefined()
})

test('titles and names stay inside the contract bounds and are never empty', () => {
  fc.assert(
    fc.property(fc.string({ maxLength: 400 }), fc.string({ maxLength: 200 }), (what, name) => {
      expect(titleOf(what).length).toBeGreaterThan(0)
      expect(titleOf(what).length).toBeLessThanOrEqual(200)
      expect(titleOf(what)).not.toContain('\n')
      expect(orchestrationTitleOf(what).length).toBeLessThanOrEqual(120)
      expect(triggerNameOf(name, what).length).toBeGreaterThan(0)
      expect(triggerNameOf(name, what).length).toBeLessThanOrEqual(100)
    }),
  )
})
