import { describe, expect, test } from 'vitest'
import { z } from 'zod'
import * as contract from '../src/index.ts'
import { hermesCopyCases } from './schemas-cases-hermes-copy.ts'

describe.each(hermesCopyCases)('%s', (name, valid, invalid) => {
  const schema = contract[name]
  test('round-trips a valid JSON fixture', () => {
    expect(schema.parse(JSON.parse(JSON.stringify(valid)))).toEqual(valid)
  })
  test('rejects an invalid fixture', () => {
    expect(schema.safeParse(invalid).success).toBe(false)
  })
})

const ok = (schema: z.ZodType, value: unknown) => schema.safeParse(value).success
const valid = (name: (typeof hermesCopyCases)[number][0]) =>
  hermesCopyCases.find(([found]) => found === name)![1] as Record<string, unknown>

test('the request refuses a field it doesn’t know, and no answer has a place for a password', () => {
  const request = valid('HermesCopyRequestSchema')
  expect(ok(contract.HermesCopyRequestSchema, { ...request, texts: ['x'] })).toBe(false)
  for (const schema of [
    contract.HermesCopyPreviewSchema,
    contract.HermesLeftResponseSchema,
    contract.EngineChangedSchema,
  ])
    expect(JSON.stringify(z.toJSONSchema(schema))).not.toMatch(/password|secret|token/i)
})

test('whatever isn’t copied as it was says why', () => {
  const item = valid('CopyItemSchema')
  for (const result of ['copied', 'changed', 'left'])
    for (const why of [null, '', 'It runs a script, not the agent.'])
      expect(ok(contract.CopyItemSchema, { ...item, result, why }), `${result} ${why}`).toBe(
        why === null ? result === 'copied' : why !== '',
      )
})

/** `engine-change.ts` as a tab opened before RT.R7 has it. */
const Old = z.enum(['score', 'codex'])
const OldPreview = z.object({
  from: Old,
  to: Old,
  blockers: z.array(
    z.object({
      kind: z.enum(['room', 'lead', 'schedule', 'workflow', 'task', 'run']),
      id: z.string(),
      label: z.string(),
      target: z.enum(['room', 'direct', 'run', 'workflow', 'schedule', 'task']).nullable(),
    }),
  ),
  instructions: z
    .object({
      text: z.string(),
      bytes: z.int().nonnegative(),
      limit: z.int().positive(),
      digest: z.string(),
    })
    .nullable(),
  access: z.enum(['read-only', 'workspace-write', 'full']).nullable(),
})
const OldChanged = z.object({
  engine: Old,
  reset: z.array(z.enum(['network', 'sandbox', 'grants', 'mcp_servers', 'access'])),
  taken: z.array(
    z.object({ field: z.enum(['name', 'role', 'workspace', 'instructions']), from: Old }),
  ),
})

test('an older tab reads that a screen went off as an answer it knows, and leaves the screen out (R6-8)', () => {
  const answer = { engine: 'codex', reset: ['network'], taken: [], screenOff: true }
  expect(contract.EngineChangedSchema.parse(answer)).toEqual(answer)
  expect(OldChanged.parse(answer)).toEqual({ engine: 'codex', reset: ['network'], taken: [] })
  // No new word for `reset`: such a tab couldn't read the whole answer.
  expect(contract.EngineChangedSchema.shape.reset.element.options).toEqual(
    OldChanged.shape.reset.element.options,
  )
})

test('an older tab reads every answer to what it can ask: a change between Score and Codex', () => {
  const change = contract.EngineChangePreviewSchema.shape
  const changed = contract.EngineChangedSchema.shape
  // The copy's own blockers are in its own preview only.
  expect(contract.EngineBlockerSchema.shape.kind.options).toEqual(
    OldPreview.shape.blockers.element.shape.kind.options,
  )
  for (const from of Old.options)
    for (const to of Old.options) {
      const preview = {
        from,
        to,
        blockers: contract.EngineBlockerSchema.shape.kind.options.map((kind) => ({
          kind,
          id: 'x',
          label: 'X',
          target: null,
        })),
        instructions:
          to === 'codex' ? { text: 'x', bytes: 1, limit: 2, digest: 'a'.repeat(64) } : null,
        access: to === 'codex' ? ('read-only' as const) : null,
      }
      expect(OldPreview.parse(contract.EngineChangePreviewSchema.parse(preview))).toEqual(preview)
      const answer = {
        engine: to,
        reset: changed.reset.element.options,
        taken: changed.taken.element.shape.field.options.map((field) => ({ field, from })),
      }
      expect(OldChanged.parse(contract.EngineChangedSchema.parse(answer))).toEqual(answer)
    }
  expect(change.to.options).toContain('hermes')
})
