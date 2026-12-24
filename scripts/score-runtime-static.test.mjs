import { ESLint } from 'eslint'
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import ts from 'typescript'
import { expect, test } from 'vitest'

// Static checks of Score's own runtime (docs/invariants/v2-runtime.md R2-2a, R2-2c, 13 #23).
const root = process.cwd()
const files = (dir) =>
  readdirSync(join(root, dir), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.(?:ts|mjs)$/.test(entry.name))
    .map((entry) => relative(root, join(entry.parentPath, entry.name)))
const naming = (dir, pattern) =>
  files(dir).filter((path) => pattern.test(readFileSync(join(root, path), 'utf8')))

// `keyFor` is named where it is made, where a provider is built (RT.R2-3 writes that file) and where a search service is
// (RT.R3-14: the key of Tavily, for its one address), and where the person's own Telegram bot is asked (RT.U5-2: its token,
// for api.telegram.org alone; no agent, tool or app can reach that module, see telegram-static). A new name here is a new way
// to a whole key: it needs a security review, not only a longer list.
const KEY_FACTORY = 'apps/server/src/runtimes/score/providers/create.ts'
const SERVICE_FACTORY = 'apps/server/src/runtimes/score/search-services/create.ts'
const TELEGRAM = 'apps/server/src/telegram/api.ts'
const KEY_STORE = 'apps/server/src/auth/provider-keys.ts'

test('only the two factories and the Telegram bot ask for a whole key, and only the key store knows what a key is sealed for (R2-2a)', () => {
  const callers = naming('apps/server/src', /\bkeyFor\b/).filter((path) => path !== KEY_STORE)
  expect(callers.sort()).toEqual([KEY_FACTORY, SERVICE_FACTORY, TELEGRAM])
  expect(naming('apps/server/src', /provider-key:/)).toEqual([KEY_STORE])
})

/** Every module a file names: imports, re-exports, `import()` and import types. */
const modulesOf = (path) => {
  const found = []
  const visit = (node) => {
    if (ts.isStringLiteralLike(node)) {
      const { parent } = node
      const named =
        ts.isImportDeclaration(parent) ||
        ts.isExportDeclaration(parent) ||
        (ts.isCallExpression(parent) && parent.expression.kind === ts.SyntaxKind.ImportKeyword) ||
        (ts.isLiteralTypeNode(parent) && ts.isImportTypeNode(parent.parent))
      if (named) found.push(node.text)
    }
    ts.forEachChild(node, visit)
  }
  visit(sourceOf(path))
  return found
}
const sourceOf = (path) =>
  ts.createSourceFile(path, readFileSync(join(root, path), 'utf8'), ts.ScriptTarget.ESNext, true)

test('Score’s own runtime takes nothing from the coding programs or from Hermes (RT.R2-12)', () => {
  const taken = files('apps/server/src/runtimes/score').flatMap((path) =>
    modulesOf(path)
      .filter((name) => name.startsWith('.'))
      .map((name) => [path, relative(root, resolve(root, dirname(path), name))]),
  )
  expect(taken.length).toBeGreaterThan(50)
  const refused = /^apps\/server\/src\/(?:runtimes\/coding|hermes)(?:\/|$)/
  // How Linux processes are named, held and ended: nothing of a coding program is in these four.
  const processes =
    /^apps\/server\/src\/runtimes\/coding\/(?:proc|pidfd-signal|pdeathsig-exec|unit-systemd-types)\.ts$/
  const inSandbox = /^apps\/server\/src\/runtimes\/score\/sandbox\//
  const wrong = taken
    .filter(([, target]) => refused.test(target))
    .filter(([path, target]) => !(inSandbox.test(path) && processes.test(target)))
  expect(wrong).toEqual([])
})

test('startServer takes the keys out of the environment before anything else (R2-12b)', () => {
  const start = sourceOf('apps/server/src/start-server.ts').statements.find(
    (node) => ts.isFunctionDeclaration(node) && node.name?.text === 'startServer',
  )
  expect(start.body.statements[0].getText()).toBe(
    'const environment = takeEnvironmentKeys(process.env)',
  )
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
