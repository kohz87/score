import fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import fc from 'fast-check'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { LiveAgentTabs } from '../../../src/hermes/live/agent-tabs.ts'
import type { HermesRunner } from '../../../src/hermes/live/cli.ts'
import { ProfilesReader } from '../../../src/hermes/live/profiles.ts'
import { LiveSettings } from '../../../src/hermes/live/settings.ts'

// Property versions of the 2.0.10 key fixes (f3c37285, cdbf8d3b, c0c404aa): which providers count as local for a key
// save, and which key sources count as "keyed".
let home: string
beforeEach(() => {
  home = fs.mkdtempSync(join(tmpdir(), 'score-local-providers-'))
  fs.mkdirSync(join(home, 'profiles', 'builder'), { recursive: true })
})
afterEach(() => fs.rmSync(home, { recursive: true, force: true }))

const answering =
  (reply: { exitCode: number; stdout?: string }): HermesRunner =>
  async (args) =>
    args.join(' ').includes('config get --json providers') ? reply : { exitCode: 0, stdout: '' }
const tabsFor = (runner: HermesRunner) => {
  const reader = new ProfilesReader(home, runner)
  return new LiveAgentTabs(
    home,
    (profile) => reader.profileHome(profile),
    (profile) => reader.invalidate(profile),
    runner,
  )
}

const id = fc.stringMatching(/^[a-z][a-z0-9-]{1,12}$/u)
const KEY_FIELDS = ['api_key', 'key_env', 'api_key_env', 'key_cmd']

test('only an entry with an address is local: a bare override of a hosted provider is not', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.dictionary(
        id,
        fc.record(
          {
            base_url: fc.webUrl(),
            name: fc.string({ maxLength: 12 }),
            default_model: fc.string({ maxLength: 12 }),
          },
          { requiredKeys: [] },
        ),
        { maxKeys: 6 },
      ),
      async (entries) => {
        const runner = answering({ exitCode: 0, stdout: JSON.stringify(entries) })
        const ids = await new LiveSettings(home, runner).localProviderIds()
        const wanted = Object.entries(entries)
          .filter(([, entry]) => entry.base_url)
          .map(([name]) => name)
        expect([...ids!].sort()).toEqual(wanted.sort())
        for (const name of wanted)
          expect(await tabsFor(runner).definesLocalProvider('builder', name)).toBe(true)
      },
    ),
    { numRuns: 40 },
  )
})

test('a failed or unreadable providers read is null (stop), only "no section" (exit 1) is none', async () => {
  const settingsFor = (reply: { exitCode: number; stdout?: string }) =>
    new LiveSettings(home, answering(reply))
  await fc.assert(
    fc.asyncProperty(
      fc.integer({ min: 2, max: 255 }),
      fc.string({ maxLength: 20 }).filter((text) => !text.startsWith('{')),
      async (exitCode, junk) => {
        expect(await settingsFor({ exitCode: -1 }).localProviderIds()).toBeNull()
        expect(await settingsFor({ exitCode, stdout: '{}' }).localProviderIds()).toBeNull()
        expect(await settingsFor({ exitCode: 0, stdout: junk }).localProviderIds()).toBeNull()
        expect(
          await tabsFor(answering({ exitCode: -1 })).definesLocalProvider('builder', 'lab'),
        ).toBeNull()
      },
    ),
    { numRuns: 30 },
  )
  expect(await settingsFor({ exitCode: 1 }).localProviderIds()).toEqual(new Set())
})

test('any key source (inline, env name, command) counts as keyed; empty or missing ones do not', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.subarray(KEY_FIELDS),
      fc.subarray(KEY_FIELDS),
      fc.string({ minLength: 1, maxLength: 12 }),
      async (set, empty, value) => {
        const entry: Record<string, string> = { base_url: 'http://10.0.0.5:8080/v1' }
        for (const name of empty) entry[name] = ''
        for (const name of set) entry[name] = value
        const runner = answering({ exitCode: 0, stdout: JSON.stringify({ lab: entry }) })
        expect(await tabsFor(runner).localProviderKeyed('builder', 'lab')).toBe(set.length > 0)
        expect(await tabsFor(runner).localProviderKeyed('builder', 'other')).toBeNull()
      },
    ),
    { numRuns: 50 },
  )
})
