import { ESLint } from 'eslint'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { expect, test } from 'vitest'

// Static checks of Score's own runtime (docs/invariants/v2-runtime.md R2-2a, R2-2c, 13 #23).
const root = process.cwd()
const files = (dir) =>
  readdirSync(join(root, dir), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.(?:ts|mjs)$/.test(entry.name))
    .map((entry) => relative(root, join(entry.parentPath, entry.name)))
const naming = (dir, pattern) =>
  files(dir).filter((path) => pattern.test(readFileSync(join(root, path), 'utf8')))

// `keyFor` is named where it is made and where a provider is built (RT.R2-3 writes that file). A new name here is a new way
// to a whole key: it needs a security review, not only a longer list.
const KEY_FACTORY = 'apps/server/src/runtimes/score/providers/create.ts'
const KEY_STORE = 'apps/server/src/auth/provider-keys.ts'

test('only the provider factory asks for a whole key, and only the key store knows what a key is sealed for (R2-2a)', () => {
  const callers = naming('apps/server/src', /\bkeyFor\b/).filter((path) => path !== KEY_STORE)
  expect(callers.filter((path) => path !== KEY_FACTORY)).toEqual([])
  expect(naming('apps/server/src', /provider-key:/)).toEqual([KEY_STORE])
})

test('every server test starts with a global fetch that throws, and only the setup touches the real one (13 #23)', () => {
  const config = readFileSync(join(root, 'apps/server/vitest.config.ts'), 'utf8')
  expect(config).toMatch(/setupFiles: \[\s*'\.\/test\/helpers\/no-network\.ts'/)
  expect(naming('apps/server/test', /\bkeepRealFetch\b|score\.test\.realFetch/).sort()).toEqual([
    'apps/server/test/helpers/loopback-fetch.ts',
    'apps/server/test/helpers/no-network.ts',
  ])
})

test('the provider packages are imported only where their shapes are known, and `ai` nowhere (R2-2c)', async () => {
  const eslint = new ESLint({ cwd: root })
  const refused = async (filePath, text) => {
    const [result] = await eslint.lintText(text, { filePath })
    return result.messages.some(({ ruleId }) => ruleId?.startsWith('no-restricted-'))
  }
  const server = 'apps/server/src'
  const sdk = "import '@ai-sdk/openai'\n"
  const ai = "import 'ai'\n"
  for (const path of [
    `${server}/http/planted.ts`,
    `${server}/hermes/planted.ts`,
    `${server}/runtimes/score/planted.ts`,
    'apps/server/test/planted.ts',
    'apps/web/src/planted.ts',
    'packages/contract/src/planted.ts',
    'scripts/planted.mjs',
  ]) {
    expect([path, await refused(path, sdk)]).toEqual([path, true])
    expect([path, await refused(path, ai)]).toEqual([path, true])
  }
  for (const path of [
    `${server}/runtimes/score/providers/planted.ts`,
    'apps/server/test/score/providers/planted.ts',
  ]) {
    expect([path, await refused(path, sdk)]).toEqual([path, false])
    expect([path, await refused(path, ai)]).toEqual([path, true])
    expect([path, await refused(path, "import 'ai/react'\n")]).toEqual([path, true])
  }
  expect(await refused(`${server}/http/planted.ts`, "void import('@ai-sdk/openai')\n")).toBe(true)
  expect(await refused(`${server}/http/planted.ts`, "void import('ai')\n")).toBe(true)
  expect(await refused(`${server}/http/planted.ts`, "import './ai.ts'\n")).toBe(false)
  // The rule that was there before still holds, in the folder with a block of its own too.
  for (const folder of ['http', 'runtimes/score/providers'])
    expect(
      await refused(`${server}/${folder}/planted.ts`, "import '../hermes/live/cli.ts'\n"),
    ).toBe(true)
  expect(await refused('apps/web/src/planted.ts', "import '@score/server'\n")).toBe(true)
}, 60_000)
