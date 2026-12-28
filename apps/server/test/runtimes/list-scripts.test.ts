import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import fc from 'fast-check'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { listRefusal } from '../../src/runtimes/coding/long-work/list-rule.ts'
import { scriptRefusal } from '../../src/runtimes/coding/long-work/list-scripts.ts'

// Decision 245, invariant LS-m: `npm run x` only for a script of this folder that isn't a release.

let folder: string
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'score-scripts-'))
})
afterEach(() => {
  rmSync(folder, { recursive: true, force: true })
})
const scripts = (all: Record<string, string>) =>
  writeFileSync(join(folder, 'package.json'), JSON.stringify({ scripts: all }))

test('a script that isn’t there, one short for a release, and one that starts a release are refused', () => {
  expect(scriptRefusal('npm run lint', folder)).toContain('no script “lint”')
  scripts({
    ...{ lint: 'eslint .', publ: 'x', rel: 'x', 'app:depl': 'x', out: 'npm publish', fine: 'x' },
    postfine: 'git -C . push',
  })
  for (const command of ['npm run lint', 'pnpm run lint', 'npm test', 'npm ci', 'node lint.js'])
    expect(scriptRefusal(command, folder), command).toBeNull()
  for (const name of ['publ', 'rel', 'app:depl', 'out', 'fine', 'toString', '__proto__', 'lin'])
    expect(scriptRefusal(`npm run ${name}`, folder), name).toBeTypeOf('string')
  expect(scriptRefusal('/usr/bin/npm --silent run-script publ', folder)).toBeTypeOf('string')
  mkdirSync(join(folder, 'copy'))
  expect(scriptRefusal('npm run lint', join(folder, 'copy'))).toBeTypeOf('string')
})

test('property: only a script that stands there is taken, whatever it is called', () => {
  const name = fc.stringMatching(/^[a-z]{1,8}(?:[:-][a-z]{1,8})?$/)
  fc.assert(
    fc.property(fc.uniqueArray(name, { maxLength: 6 }), name, (all, asked) => {
      scripts(Object.fromEntries(all.map((one) => [one, 'true'])))
      const taken = scriptRefusal(`npm run ${asked}`, folder) === null
      if (taken) expect(all).toContain(asked)
      if (/publ|rele|depl|push/.test(asked)) expect(taken).toBe(false)
    }),
    { numRuns: 500 },
  )
})

test('other agents, keepers of secrets, files of sign-ins and options that write are refused', () => {
  for (const command of [
    ...['claude -p x', 'codex exec x', '/usr/local/bin/claude --version', 'gemini x'],
    ...['pass show x', 'gpg --list-keys', 'sops -d x', 'ssh-add x'],
    ...['cat service-account.json', 'cat .my.cnf', 'head .bash_history', 'cat terraform.tfstate'],
    ...[
      'tree -o out.txt',
      'tree -ao out.txt',
      'tree -R',
      'date -s x',
      'hostname x',
      'file -C -m x',
    ],
  ])
    expect(listRefusal(command), command).toBeTypeOf('string')
  for (const command of ['tree -a src', 'date -Iseconds', 'hostname', 'file -b a.png'])
    expect(listRefusal(command), command).toBeNull()
})
