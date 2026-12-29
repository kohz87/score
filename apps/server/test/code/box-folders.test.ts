import fs from 'node:fs'
import path from 'node:path'
import { expect, test } from 'vitest'
import {
  copyRoot,
  COPIES,
  FIRST,
  makeCopyFolder,
  ownPlace,
} from '../../src/code/copies/copy-place.ts'
import { isClosed } from '../../src/code/folders.ts'
import { workspaceBase } from '../../src/workspace/base.ts'
import { rootPolicyFor } from '../../src/workspace/root-policy.ts'
import { boxRoot } from './git/helpers.ts'
import { AGENT, place, PROJECT, TWIN } from './helpers.ts'

// Every folder that Score hands to a box, by the rules of the running server (BUG NEW GG-24). The boxes of all tests with real Git
// ask the same rules at every start (`git/helpers.ts`).

const ID = '00000000-0000-4000-8000-000000000001'

test('these files start a box, and each folder they hand to one is one of the kinds below', () => {
  const src = path.join(import.meta.dirname, '../../src')
  const starts = fs
    .readdirSync(src, { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.ts') && !name.startsWith('fake/'))
    .filter((name) => /\bsandbox\s*\.run\(/.test(fs.readFileSync(path.join(src, name), 'utf8')))
  // Another one here? Its folder needs a case in the next test.
  expect(starts.sort()).toEqual([
    // The folder that `folders.openFolder` opened.
    'code/command.ts',
    // The same, a goal's copy, or the place of a first version.
    'code/git/git-run.ts',
    // The workspace of an agent.
    'runtimes/score/tools/file-tools.ts',
    'runtimes/score/tools/shell-tool.ts',
    // Hands on what those ask for.
    'start-server-score-tools.ts',
  ])
})

test('the running server’s rules let a box into each of them, and into nothing of Score’s own data', async () => {
  const at = place()
  const config = { home: path.join(at.home, '.score'), hermesHome: path.join(at.home, '.hermes') }
  const policy = rootPolicyFor(config, at.db)
  const rootOf = boxRoot(policy)
  // As without any setting.
  const { base } = workspaceBase({ mode: 'live', workspaces: undefined }, at.db)
  expect(base).toBe(path.join(at.home, 'score-workspaces'))
  const copies = await ownPlace(base, COPIES, policy)
  const roots = [copyRoot(copies, ID, 0), copyRoot(copies, ID.replace(/1$/, '2'), 2)]
  for (const root of roots) await makeCopyFolder(root)
  const first = path.join(await ownPlace(base, FIRST, policy), 'score-x')
  fs.mkdirSync(first)
  const opened: string[] = []
  for (const ref of [AGENT, PROJECT, TWIN]) {
    const folder = await at.folders.openFolder(ref)
    if (isClosed(folder)) throw new Error(folder.reason)
    opened.push(folder.root)
  }
  for (const folder of [...opened, ...roots, first]) expect(await rootOf(folder)).toBe(folder)

  for (const name of ['', 'code/first', `removed-copies/${ID}/copy`]) {
    const folder = path.join(config.home, name)
    fs.mkdirSync(folder, { recursive: true })
    await expect(rootOf(folder), folder).rejects.toThrow(/own data/)
  }
})
