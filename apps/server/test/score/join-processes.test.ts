import { execFile as realExecFile } from 'node:child_process'
import { afterEach, expect, test, vi } from 'vitest'
import { buildChildEnv } from '../../src/runtimes/coding/env.ts'
import { addAgent, newChat, say, settled, start } from './join-helpers.ts'

// R2-12b: whatever Score starts, from its very first process on, gets no provider key.

const started = vi.hoisted(() => ({ list: [] as { command: string; env: NodeJS.ProcessEnv }[] }))
vi.mock('node:child_process', async (original) => {
  const { promisify } = await import('node:util')
  const real = await original<Record<string, unknown>>()
  const watched = (work: (...args: unknown[]) => unknown) => {
    const wrapper = (...args: unknown[]) => {
      const options = args.find(
        (arg) => typeof arg === 'object' && arg !== null && !Array.isArray(arg),
      ) as { env?: NodeJS.ProcessEnv } | undefined
      started.list.push({ command: String(args[0]), env: { ...(options?.env ?? process.env) } })
      return work(...args)
    }
    const custom = (work as unknown as Record<symbol, unknown>)[promisify.custom]
    if (typeof custom === 'function')
      Object.defineProperty(wrapper, promisify.custom, {
        value: watched(custom as (...args: unknown[]) => unknown),
      })
    return wrapper
  }
  const names = ['spawn', 'spawnSync', 'execFile', 'execFileSync', 'fork', 'exec', 'execSync']
  return {
    ...real,
    ...Object.fromEntries(
      names.map((name) => [name, watched(real[name] as (...args: unknown[]) => unknown)]),
    ),
  }
})
afterEach(() => vi.unstubAllEnvs())

test('no process gets a key of the environment, and Score’s own environment has none after the start (R2-12b)', async () => {
  const key = 'made-up-key-of-the-environment-01'
  vi.stubEnv('SCORE_KEY_HELPER_MODELS', key)
  vi.stubEnv('SCORE_KEY_HELPER_MODELS_ORIGIN', 'http://127.0.0.1:9')
  const joined = await start()
  expect(Object.keys(process.env).filter((name) => name.startsWith('SCORE_KEY_'))).toEqual([])
  await addAgent(joined)
  const { items } = await joined.api<{ items: { id: string }[] }>('GET', '/api/model-providers')
  expect(items.find(({ id }) => id === 'helper-models')).toMatchObject({
    key: { source: 'environment', last4: 't-01' },
  })
  await settled(joined, await say(joined, await newChat(joined), 'Hello'))

  // The Hermes command, with a stand-in for the program: only its variables matter.
  const { runHermes } = await vi.importActual<typeof import('../../src/hermes/live/cli.ts')>(
    '../../src/hermes/live/cli.ts',
  )
  const variables: unknown[] = []
  await runHermes(['--version'], {
    timeoutMs: 1000,
    execute: ((...args: Parameters<typeof realExecFile>) => {
      variables.push(args[2])
      ;(args.at(-1) as (error: null, stdout: string) => void)(null, '')
    }) as unknown as typeof realExecFile,
  })
  expect(variables).toHaveLength(1)

  // Git for the knowledge folder at least, or the watch above sees nothing.
  expect(started.list.map((one) => one.command)).toContain('git')
  const all = JSON.stringify([started.list, variables, buildChildEnv(process.env)])
  expect(all).not.toContain(key)
  expect(all).not.toContain('SCORE_KEY_')
}, 60_000)
