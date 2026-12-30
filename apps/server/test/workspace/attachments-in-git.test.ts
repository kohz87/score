import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { attachmentNote } from '../../src/domain/attachment-input.ts'
import { Workspace } from '../../src/workspace/workspace.ts'
import { gitIn } from '../code/git/helpers.ts'
import { home as person, policy, setupWorkspace } from './workspace-fixtures.ts'

// NEW RF-9: a person's file never gets into a commit by `git add -A`. With real Git.

setupWorkspace()

const DAY = '2026-12-30'
const FOLDER = `attachments/${DAY}`
const PDF = Buffer.from('%PDF-1.4\nmade up\n%%EOF')

function made() {
  const home = mkdtempSync(join(person, 'case-'))
  const root = join(home, 'project')
  mkdirSync(root)
  const attach = async (folder = root, name = 'plan.pdf') => {
    const workspace = await Workspace.open(folder, policy)
    const document = { mediaId: 'm', name, contentType: 'application/pdf', size: PDF.length }
    return attachmentNote({
      ...{ agentId: 'coder', documents: [{ ...document, load: () => PDF }], references: [] },
      ...{ day: DAY, workspace: () => Promise.resolve(workspace) },
    })
  }
  const init = (folder = root) => {
    gitIn(folder, ['init', '-q', '-b', 'main'])
    gitIn(folder, ['commit', '-q', '--allow-empty', '-m', 'First'])
  }
  return { home, root, attach, init }
}
const status = (root: string) => gitIn(root, ['status', '--porcelain', '--untracked-files=all'])
function nothingToCommit(root: string) {
  expect(status(root)).toBe('')
  gitIn(root, ['add', '-A'])
  expect(gitIn(root, ['diff', '--cached', '--name-only'])).toBe('')
}

test('an attachment in a repository is no change, and git add -A leaves it and the list itself out', async () => {
  const { root, attach, init } = made()
  init()
  expect((await attach()).saved).toEqual([{ mediaId: 'm', path: `${FOLDER}/plan.pdf` }])
  expect(readFileSync(join(root, FOLDER, 'plan.pdf'))).toEqual(PDF)
  expect(readFileSync(join(root, FOLDER, '.gitignore'), 'utf8')).toBe('*\n')
  await attach(root, 'second.pdf')
  nothingToCommit(root)
})

test('also in a folder inside a repository, and in a worktree', async () => {
  const { home, root, attach, init } = made()
  init()
  mkdirSync(join(root, 'packages/one'), { recursive: true })
  await attach(join(root, 'packages/one'))
  gitIn(root, ['worktree', 'add', '-q', join(home, 'tree')])
  await attach(join(home, 'tree'))
  for (const one of [join(root, 'packages/one'), join(home, 'tree')]) {
    expect(existsSync(join(one, FOLDER, 'plan.pdf'))).toBe(true)
    nothingToCommit(one)
  }
})

test('a folder that is in no repository gets no list, also when an empty .git lies in it', async () => {
  const { root, attach } = made()
  await attach()
  expect(existsSync(join(root, FOLDER, 'plan.pdf'))).toBe(true)
  expect(existsSync(join(root, FOLDER, '.gitignore'))).toBe(false)
  const other = made()
  mkdirSync(join(other.root, '.git'))
  await other.attach()
  expect(existsSync(join(other.root, FOLDER, '.gitignore'))).toBe(false)
})

test('a folder of that day that is there already stays as it is, with its list or without one', async () => {
  for (const list of [null, '# mine\n']) {
    const { root, attach, init } = made()
    init()
    mkdirSync(join(root, FOLDER), { recursive: true })
    const file = join(root, FOLDER, '.gitignore')
    if (list !== null) writeFileSync(file, list)
    expect((await attach()).saved).toHaveLength(1)
    expect(existsSync(file) ? readFileSync(file, 'utf8') : null).toBe(list)
  }
})

test('a link in the place of either folder is refused, and nothing is written where it leads', async () => {
  for (const link of ['attachments', FOLDER]) {
    const { home, root, attach, init } = made()
    init()
    const elsewhere = join(home, 'elsewhere')
    mkdirSync(elsewhere)
    if (link === FOLDER) mkdirSync(join(root, 'attachments'))
    symlinkSync(elsewhere, join(root, link))
    const { saved, notices } = await attach()
    expect(saved).toEqual([])
    expect(notices).toHaveLength(1)
    expect(existsSync(join(elsewhere, DAY))).toBe(false)
    expect(existsSync(join(elsewhere, '.gitignore'))).toBe(false)
    expect(existsSync(join(elsewhere, 'plan.pdf'))).toBe(false)
  }
})
