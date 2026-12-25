import type { AgentContext, TaskDetail, TaskSummary } from '@score/contract'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { FAKE_CLI } from '../runtimes/coding-fixtures.ts'
import { newHome, start, until, rowsOf, type Joined } from './join-helpers.ts'

// Decision 230 with S6-3 and S6-8: a coding program that works on a task is given no level of effort that its model lacks, as in a
// chat, and its context length is one that nobody knows, before and after. The whole server with the stand-in programs.

let joined: Joined
let log: string
let workspace: string
beforeEach(async () => {
  vi.setConfig({ testTimeout: 60_000 })
  vi.stubEnv('SCORE_CODING_FAKE_CLI', FAKE_CLI)
  const home = newHome()
  log = join(home, '..', 'fake-cli.log')
  vi.stubEnv('SCORE_CODING_FAKE_LOG', log)
  workspace = join(home, '..', 'ws')
  joined = await start(home)
  mkdirSync(workspace, { recursive: true })
})
afterEach(() => void vi.unstubAllEnvs())

const turns = (model: string) =>
  existsSync(log)
    ? readFileSync(log, 'utf8')
        .trim()
        .split('\n')
        .map((line) => (JSON.parse(line) as { args: string[] }).args)
        .filter((args) => args.includes(model))
    : []

test.each([
  ['claude-code', 'claude-haiku-4-5', 'opus', /--effort high/],
  ['codex', 'gpt-4o', 'gpt-5-codex', /model_reasoning_effort="high"/],
])('%s on a task: a level its model lacks is not sent', async (runtime, without, taking, flag) => {
  const { api } = joined
  await api('POST', '/api/coding-agents', {
    ...{ id: 'coder', name: 'Coder', runtime, workspace, model: taking },
    ...{ permission: 'workspace-write', acknowledgeReads: true },
    style: { color: '#19C39A', shape: 'hexagon' },
  })
  await api('PATCH', '/api/coding-agents/coder', { effort: 'high' })
  const work = async () => {
    const { id } = await api<TaskSummary>('POST', '/api/tasks', {
      ...{ title: 'Look', body: '[fixture:task] [task:DONE]', assignee: 'coder' },
    })
    await api('POST', `/api/tasks/${id}/actions`, { action: 'start' })
    await until(() => rowsOf(joined, "SELECT 1 FROM score_tasks WHERE id = ? AND status = 'done'", id)[0]) // prettier-ignore
    expect((await api<TaskDetail>('GET', `/api/tasks/${id}`)).outcome).toBe('done')
  }
  await work()
  await api('PATCH', '/api/coding-agents/coder', { model: without })
  await work()
  expect(turns(taking).map((args) => flag.test(args.join(' ')))).toEqual([true])
  expect(turns(without).map((args) => /effort/.test(args.join(' ')))).toEqual([false])
  const context = await api<AgentContext>('GET', '/api/agents/coder/context')
  expect(context.contextLength).toBeNull()
})
