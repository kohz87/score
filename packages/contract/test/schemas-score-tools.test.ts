import { describe, expect, test } from 'vitest'
import { z } from 'zod'
import * as contract from '../src/index.ts'
import * as f from './fixtures.ts'
import { scoreAgentCases } from './schemas-cases-score-agents.ts'
import { scoreToolCases } from './schemas-cases-score-tools.ts'

describe.each(scoreToolCases)('%s', (name, valid, invalid) => {
  const schema = contract[name]
  test('round-trips a valid JSON fixture', () => {
    expect(schema.parse(JSON.parse(JSON.stringify(valid)))).toEqual(valid)
  })
  test('rejects an invalid fixture', () => {
    expect(schema.safeParse(invalid).success).toBe(false)
  })
})

const ok = (schema: z.ZodType, value: unknown) => schema.safeParse(value).success
const valid = (name: (typeof scoreToolCases)[number][0]) =>
  scoreToolCases.find(([found]) => found === name)![1] as Record<string, unknown>

const REQUESTS = scoreToolCases.map(([name]) => name).filter((name) => name.includes('Request'))

test.each(REQUESTS)('%s refuses a field it doesn’t know', (name) => {
  expect(ok(contract[name], valid(name))).toBe(true)
  expect(ok(contract[name], { ...valid(name), extra: 1 })).toBe(false)
})

test('no answer has a place for a secret or a password', () => {
  const answers = scoreToolCases.map(([name]) => name).filter((name) => !REQUESTS.includes(name))
  expect(answers).toContain('McpServersResponseSchema')
  for (const schema of [...answers.map((name) => contract[name]), contract.ApprovalSchema]) {
    const names = JSON.stringify(z.toJSONSchema(schema)).match(/"[^"]*"(?=:)/g)!
    expect(
      names.filter((name) => /secret|password|token/i.test(name) && name !== '"hasSecret"'),
    ).toEqual([])
  }
  // The secret isn't let through by accident either.
  const answer = { ...valid('McpServerSchema'), secret: 'made-up-secret' }
  expect(contract.McpServerSchema.parse(answer)).not.toHaveProperty('secret')
})

test('an approval of a Score agent says where it runs and what “session” covers; the others need neither', () => {
  const own = {
    ...f.approval,
    origin: 'score-agent',
    sandbox: { kind: 'docker', network: false, folder: '/work/example' },
    grant: 'git force push, in this chat and folder',
  }
  expect(contract.ApprovalSchema.parse(own)).toEqual(own)
  const unknown = { ...own, sandbox: { kind: null, network: false, folder: null }, grant: null }
  expect(contract.ApprovalSchema.parse(unknown)).toEqual(unknown)
  expect(contract.ApprovalSchema.parse(f.approval)).toEqual(f.approval)
  expect(ok(contract.ApprovalSchema, { ...own, sandbox: { kind: 'docker' } })).toBe(false)
})

test('a card can name four places, an agent’s setting only two, and an older tab reads past the new fields', () => {
  expect(contract.ApprovalPlaceKindSchema.options).toEqual([
    'docker',
    'local',
    'desk',
    'shared-desk',
  ])
  for (const kind of contract.ApprovalPlaceKindSchema.options)
    expect(ok(contract.ApprovalPlaceSchema, { kind, network: false, folder: null }), kind).toBe(
      true,
    )
  expect(contract.SandboxKindSchema.options).toEqual(['docker', 'local'])
  for (const sandbox of ['desk', 'shared-desk'])
    expect(ok(contract.PatchAgentProfileRequestSchema, { sandbox }), sandbox).toBe(false)
  for (const screen of [true, false])
    expect(ok(contract.PatchAgentProfileRequestSchema, { screen })).toBe(true)
  // As the schemas were before RT.R6.
  const status = valid('SandboxStatusSchema')
  const older = contract.SandboxStatusSchema.omit({ desk: true })
  expect(older.parse(status)).toEqual({ docker: status.docker, local: status.local })
  const profile = contract.AgentProfileSchema.omit({ screen: true })
  const writer = scoreAgentCases.find(([name]) => name === 'AgentProfileSchema')![1] as object
  expect(writer).toHaveProperty('screen')
  expect(profile.parse(writer)).not.toHaveProperty('screen')
})

test('more reach for an agent needs the password; less doesn’t', () => {
  const patch = contract.PatchAgentProfileRequestSchema
  for (const change of [{ sandbox: 'local' }, { network: true }]) {
    expect(ok(patch, change)).toBe(false)
    expect(ok(patch, { name: 'Builder', ...change })).toBe(false)
    expect(ok(patch, { ...change, password: 'example' })).toBe(true)
  }
  for (const change of [{ sandbox: 'docker' }, { network: false }, { workspace: null }])
    expect(ok(patch, change)).toBe(true)
  expect(ok(patch, { password: 'example' })).toBe(false)
  expect(ok(patch, { workspace: '' })).toBe(false)
})

test('a secret and a header name come exactly with the sign-in that uses them, and with the password', () => {
  const { secret, password, ...base } = valid('CreateMcpServerRequestSchema')
  for (const auth of contract.McpAuthSchema.options)
    for (const withSecret of [false, true])
      for (const headerName of [undefined, 'X-Example-Key'])
        for (const withPassword of [false, true]) {
          const body = {
            ...base,
            auth,
            headerName,
            ...(withSecret ? { secret } : {}),
            ...(withPassword ? { password } : {}),
          }
          expect(ok(contract.CreateMcpServerRequestSchema, body), JSON.stringify(body)).toBe(
            (auth !== 'none') === withSecret &&
              (auth === 'header') === (headerName !== undefined) &&
              (!withSecret || withPassword),
          )
          // `local` opens addresses inside this computer: never without the password.
          expect(ok(contract.CreateMcpServerRequestSchema, { ...body, local: true })).toBe(
            withPassword && ok(contract.CreateMcpServerRequestSchema, body),
          )
        }
  const patch = contract.PatchMcpServerRequestSchema
  expect(ok(patch, { secret })).toBe(false)
  expect(ok(patch, { secret, password })).toBe(true)
  // The review of RT.R3-1, finding 9: a new address and `local` went through without it.
  for (const change of [{ url: 'https://other.example/mcp' }, { local: true }]) {
    expect(ok(patch, change)).toBe(false)
    expect(ok(patch, { label: 'Mine', ...change })).toBe(false)
    expect(ok(patch, { ...change, password })).toBe(true)
  }
  expect(ok(patch, { local: false })).toBe(true)
  for (const bad of ['short', 'line\nbreak-in-it', 'x'.repeat(4097)])
    expect(ok(patch, { secret: bad, password })).toBe(false)
  expect(ok(patch, { headerName: 'X-Key: 1' })).toBe(false)
})
