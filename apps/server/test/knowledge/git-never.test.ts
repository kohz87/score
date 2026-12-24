import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { expect, test } from 'vitest'

// U2-13i: Score never rewrites, prunes or expires anything in the Git of the notes' folder.

const root = path.resolve(import.meta.dirname, '../../src/knowledge')
const NEVER = [
  ...[
    'filter-branch',
    'filter-repo',
    'fast-import',
    'fast-export',
    'gc',
    'prune',
    'repack',
    'reflog',
  ],
  ...['update-ref', 'reset', 'rebase', 'checkout', 'switch', 'stash', 'push', 'maintenance'],
  ...['--force', '-f', '--prune', 'symbolic-ref', 'replace', 'branch', 'tag'],
]

test('no code of Knowledge has a word that takes something out of Git', () => {
  const files = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((name) =>
    name.endsWith('.ts'),
  )
  expect(files.length).toBeGreaterThan(40)
  const running = files.filter((name) => {
    // Without comments, which may well say what is never done.
    const text = readFileSync(path.join(root, name), 'utf8').replace(/^\s*(?:\/\/|\/?\*).*$/gm, '')
    const isGit = /\bgit\.(?:look|commit)\(|\bVaultGit\b|child_process/.test(text)
    if (isGit)
      for (const word of NEVER) expect(text, name).not.toMatch(new RegExp(`['"\`]${word}['"\` ]`))
    // As a word of its own it is also an answer of Score's.
    if (isGit) expect(text, name).not.toMatch(/\[\s*'clean'/)
    return isGit
  })
  expect(running).toEqual(expect.arrayContaining(['git.ts', 'memory/git-look.ts']))
  // Git's own tidying after a commit packs, and lets go of nothing.
  const git = readFileSync(path.join(root, 'git.ts'), 'utf8')
  for (const key of ['gc.pruneExpire', 'gc.reflogExpire', 'gc.reflogExpireUnreachable'])
    expect(git).toContain(`${key}=never`)
})
