import { expect, test } from 'vitest'
import { JobSubagentsRequestSchema, JobSubagentsSchema } from '../src/index.ts'

// Decision 197: null is "no limit" in requests and answers; an answer always says which.
test('a subagent total can be null, and an answer never leaves it out', () => {
  const answer = { enabled: true, maxConcurrent: null, used: 0 }
  expect(JobSubagentsSchema.safeParse({ ...answer, maxTotal: null }).success).toBe(true)
  expect(JobSubagentsSchema.safeParse(answer).success).toBe(false)
  expect(JobSubagentsRequestSchema.parse({ maxTotal: null })).toEqual({ maxTotal: null })
  expect(JobSubagentsRequestSchema.parse({ maxTotal: 20 })).toEqual({ maxTotal: 20 })
  expect(JobSubagentsRequestSchema.safeParse({ maxTotal: 0 }).success).toBe(false)
})
