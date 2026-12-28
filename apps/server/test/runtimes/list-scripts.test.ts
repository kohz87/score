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

test('what a script calls, and what goes before and after each, is looked at to the end of the chain', () => {
  const push = 'git push origin main'
  const chains: Record<string, string>[] = [
    { gen: push },
    { gen: 'node a.js', pregen: push },
    { gen: 'node a.js', postgen: push },
    { gen: 'npm run a && node b.js', a: 'pnpm run b', b: push },
    { gen: 'npm-run-all -s "a:*"', 'a:one': 'x', 'a:two': 'yarn b', b: 'x', postb: push },
    { gen: 'concurrently "npm:a" "npm:b"', a: 'x', b: push },
    { gen: 'node --run a', a: push },
    { gen: 'npm run ship:publ', 'ship:publ': 'x' },
    { gen: 'npm run a', a: 'npm run gen', prea: push },
  ]
  for (const all of chains) {
    scripts(all)
    expect(scriptRefusal('npm run gen', folder), JSON.stringify(all)).toBeTypeOf('string')
  }
  scripts({ gen: 'npm run a', a: 'npm run gen && node b.js', b: push, prepare: 'husky' })
  for (const command of ['npm run gen', 'npm test', 'npm ci'])
    expect(scriptRefusal(command, folder)).toBeNull()
  scripts({ pretest: push, test: 'x', postinstall: 'npm run b', b: push })
  expect(scriptRefusal('npm test', folder)).toBeTypeOf('string')
  expect(scriptRefusal('npm ci', folder)).toContain('“b”')
})

test('property: a push anywhere in a chain of any length is found', () => {
  const how = fc.constantFrom('npm run ', 'pnpm run ', 'yarn ', 'bun run ', 'npx run-s ')
  const hook = fc.constantFrom('', 'pre', 'post')
  fc.assert(
    fc.property(fc.array(fc.tuple(how, hook), { minLength: 1, maxLength: 12 }), (steps) => {
      const all: Record<string, string> = {}
      steps.forEach(([call, around], at) => {
        all[`q${at}`] = 'node x.js'
        all[`${around}q${at}`] = at + 1 < steps.length ? `${call}q${at + 1}` : 'node y.js'
      })
      scripts(all)
      expect(scriptRefusal('npm run q0', folder)).toBeNull()
      const last = steps.length - 1
      scripts({ ...all, [`${steps[last]![1]}q${last}`]: 'git push' })
      expect(scriptRefusal('npm run q0', folder)).toBeTypeOf('string')
    }),
    { numRuns: 200 },
  )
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
