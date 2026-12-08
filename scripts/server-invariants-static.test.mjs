import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, expect, test } from 'vitest'
import { checkServerInvariants } from './server-invariants-static.mjs'

const roots = []
afterEach(() => roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true })))

const CLEAN = {
  'apps/server/src/app.ts': 'registerCsrfGuard(app, config)\nregisterThingRoutes(app)\n',
  'apps/server/src/auth/csrf.ts': "const m = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])\n",
  'apps/server/src/hermes/index.ts': 'export {}\n',
  'apps/server/src/hermes/live/cli.ts':
    "spawn('hermes', [])\nconst h = '.hermes/x'\nconst n = 'on_session_start'\n",
  'apps/server/src/http/a.ts':
    "import { x } from '../hermes/index.ts'\nimport { execFile } from 'node:child_process'\n// ~/.hermes is only a comment\n",
}

function project(extra = {}) {
  const root = mkdtempSync(join(tmpdir(), 'score-inv-static-'))
  roots.push(root)
  for (const [path, text] of Object.entries({ ...CLEAN, ...extra })) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  return root
}

test('a clean tree passes, and the real tree has no violations', () => {
  expect(checkServerInvariants(project())).toEqual([])
  expect(checkServerInvariants(process.cwd())).toEqual([])
})

test.each([
  [
    'a deep import into hermes/',
    "import { x } from '../hermes/live/cli.ts'\n",
    /import only hermes\/index\.ts/,
  ],
  [
    'a deep import in a template literal (EG review)',
    'void import(`../hermes/live/config-cache.ts`)\n',
    /import only hermes\/index\.ts/,
  ],
  [
    'a deep import in double quotes',
    'import { x } from "../hermes/live/cli.ts"\n',
    /import only hermes\/index\.ts/,
  ],
  [
    'an import built at run time',
    'void import(`../hermes/${name}`)\n',
    /import only hermes\/index\.ts/,
  ],
  ['a Hermes path', "const p = join(home, '.hermes/profiles')\n", /Hermes path/],
  ['a Hermes hook name', "if (e === 'on_kanban_task_updated') {}\n", /hook or event/],
  ['the hermes CLI', "execFile('hermes', ['chat'])\n", /hermes CLI/],
  ['a shell spawn', 'spawn(cmd, { shell: true })\n', /shell: true/],
  ['exec', "import { exec } from 'node:child_process'\n", /exec\/execSync/],
  ['a local-time call', 'const h = new Date().getHours()\n', /local-time/],
])('flags %s outside its allowed place', (_name, text, message) => {
  const errors = checkServerInvariants(project({ 'apps/server/src/http/bad.ts': text }))
  expect(errors).toHaveLength(1)
  expect(errors[0]).toMatch(message)
})

test('flags a route registered before the CSRF guard, a missing guard, and a guard missing a method', () => {
  expect(
    checkServerInvariants(
      project({
        'apps/server/src/app.ts': 'registerThingRoutes(app)\nregisterCsrfGuard(app, c)\n',
      }),
    )[0],
  ).toMatch(/before the CSRF guard/)
  expect(
    checkServerInvariants(project({ 'apps/server/src/app.ts': 'registerThingRoutes(app)\n' }))[0],
  ).toMatch(/never calls/)
  expect(
    checkServerInvariants(project({ 'apps/server/src/auth/csrf.ts': "['POST', 'PUT']\n" }))[0],
  ).toMatch(/PATCH and DELETE/)
})

test('local-time calls stay allowed in the three listed files', () => {
  const root = project({ 'apps/server/src/domain/now.ts': 'd.setHours(0, 0, 0, 0)\n' })
  expect(checkServerInvariants(root)).toEqual([])
})

test('a root without apps/server/src is skipped', () => {
  expect(checkServerInvariants(mkdtempSync(join(tmpdir(), 'score-inv-empty-')))).toEqual([])
})
