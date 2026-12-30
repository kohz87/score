import fc from 'fast-check'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, test } from 'vitest'
import {
  asksToLeave,
  readsOutside,
  wantsPackages,
} from '../../src/runtimes/coding/agent-box/leaving.ts'

let top: string
const at = () => ({ folder: join(top, 'project'), cwd: join(top, 'project'), own: [join(top, 'own')], home: join(top, 'home') }) // prettier-ignore
beforeAll(() => {
  top = realpathSync(mkdtempSync(join(tmpdir(), 'leaving-')))
  for (const name of ['project/src', 'own', 'home', 'else'])
    mkdirSync(join(top, name), { recursive: true })
  symlinkSync(join(top, 'else'), join(top, 'project', 'link'))
})
afterAll(() => rmSync(top, { recursive: true, force: true }))

const name = fc.stringMatching(/^[a-z]{1,6}$/)
test('every reading tool: inside the folder no question, anywhere else one', () => {
  fc.assert(
    fc.property(
      fc.constantFrom(
        'Read:file_path',
        'LS:path',
        'Glob:path',
        'Grep:path',
        'LSP:filePath',
        'NotebookRead:notebook_path',
      ),
      fc.array(name, { maxLength: 3 }),
      (which, parts) => {
        const [tool, field] = which.split(':') as [string, string]
        const reads = (path: string) => readsOutside(tool, { [field]: path }, at())
        const rest = parts.join('/')
        expect(reads(join(top, 'project', 'src', rest))).toBe(false)
        expect(reads(join('src', rest))).toBe(false)
        expect(reads(join(top, 'own', rest))).toBe(false)
        for (const path of [
          join(top, 'else', rest),
          join('..', 'else', rest),
          join('link', rest),
          `~/${rest}`,
          join(top, 'project2', rest),
          '/etc',
        ])
          expect(reads(path), path).toBe(true)
      },
    ),
  )
})
test.each([
  ['Glob', { pattern: '**/*.ts' }, false],
  ['Glob', { pattern: '/etc/*' }, true],
  ['Glob', { pattern: '../else/*' }, true],
  ['Glob', { pattern: 'src/../../else/*' }, true],
  ['Glob', { pattern: '{src,../else}/*' }, true],
  ['Glob', { pattern: '~/x*' }, true],
  ['Grep', { pattern: '/etc', path: 'src' }, false],
  ['Grep', { pattern: 'a..b' }, false],
  ['Grep', { pattern: 'x', glob: '../else/**' }, true],
  ['Edit', { file_path: '/etc/x' }, false],
])('%s %j', (tool, input, outside) => {
  expect(readsOutside(tool, input, at())).toBe(outside)
})

test('only a plain true leaves the box, and only for a command', () => {
  fc.assert(
    fc.property(fc.anything(), (value) => {
      expect(asksToLeave('Bash', { dangerouslyDisableSandbox: value })).toBe(value === true)
      expect(asksToLeave('Read', { dangerouslyDisableSandbox: value })).toBe(false)
    }),
  )
})

test.each([
  ['npm install', true],
  ['cd web && npm ci', true],
  ['CI=1 pnpm add x', true],
  ['yarn', true],
  ['npx tsc', true],
  ['bash -c "npm i"', true],
  ['npm test', false],
  ['npm run build', false],
  ['pnpm install --offline', false],
  ['echo npm install', false],
  ['yarn build', false],
  ['git commit -m "npm install"', false],
  // As Claude Code really wrote it: too much for Score to take apart.
  [
    `npm install is-odd 2>&1; echo "install exit=$?"; node -e "console.log(require('is-odd')(3))" 2>&1; echo "run exit=$?"`,
    true,
  ],
  [`node -e "console.log(require('a')(3))"; echo "exit=$?"`, false],
] as const)('%s wants packages: %s', (command, wants) => {
  expect(wantsPackages(command, at().folder)).toBe(wants)
})
