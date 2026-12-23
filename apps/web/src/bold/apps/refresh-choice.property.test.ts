import { AppPatchSchema, type AppRefresh } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { ANOTHER, anotherTime, refreshOptions, type RefreshDay } from './refresh-choice.ts'

const UTC = 'UTC'
const schedules = fc.constantFrom('0 8 * * 1', '0 7 * * *', '30 9 * * 1-5', 'every 2h', '1 2 3 4 5')
const jobs = fc.uniqueArray(
  fc.record({
    id: fc.constantFrom('a', 'b', 'c'),
    schedule: schedules,
    timezone: fc.constantFrom(null, undefined, 'UTC', 'Asia/Tokyo'),
  }),
  { selector: (job) => job.id },
)
const recipes = fc.uniqueArray(
  fc.record({
    workflowId: fc.constantFrom('w1', 'w2'),
    recipeName: fc.string({ minLength: 1 }),
    schedule: schedules,
  }),
  { selector: (recipe) => recipe.workflowId },
)
const refresh: fc.Arbitrary<AppRefresh> = fc.oneof(
  fc.constantFrom('never' as const, 'on_open' as const),
  fc.record({ job: fc.constantFrom('a', 'b', 'c', 'gone') }),
  fc.record({ recipeSchedule: fc.constantFrom('w1', 'w2', 'gone') }),
)

test('the list always has the app’s own line, once, and each line asks for something the contract takes', () => {
  fc.assert(
    fc.property(refresh, jobs, recipes, (now, someJobs, someRecipes) => {
      const { value, options } = refreshOptions(now, someJobs, someRecipes, UTC)
      expect(options.filter((option) => option.value === value)).toHaveLength(1)
      expect(new Set(options.map((option) => option.value)).size).toBe(options.length)
      expect(options.at(-1)!.value).toBe(ANOTHER)
      for (const { patch } of options)
        if (patch !== null) expect(AppPatchSchema.safeParse({ refresh: patch }).success).toBe(true)
      // "Never" and "When I open it" are said of an app only when they are so.
      if (typeof now === 'string') expect(value).toBe(now)
      else expect(['never', 'on_open']).not.toContain(value)
    }),
    { numRuns: 300 },
  )
})

test('a job in another zone isn’t shown as the same time here', () => {
  const job = { id: 'a', schedule: '0 7 * * *', timezone: 'Asia/Tokyo' }
  const { value, options } = refreshOptions({ job: 'a' }, [job], [], UTC)
  expect(options.find((option) => option.value === value)!.label).toBe(
    'Every day, 07:00 (Asia/Tokyo)',
  )
})

test('every day and time is a schedule the contract takes; no time is none', () => {
  const days = fc.constantFrom<RefreshDay>('daily', 'weekdays', '0', '1', '2', '3', '4', '5', '6')
  fc.assert(
    fc.property(days, fc.nat(23), fc.nat(59), (day, h, m) => {
      const time = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
      const patch = anotherTime(day, time, UTC)
      expect(AppPatchSchema.safeParse({ refresh: patch }).success).toBe(true)
    }),
    { numRuns: 100 },
  )
  expect(anotherTime('daily', '', UTC)).toBeNull()
})
