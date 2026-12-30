import fs from 'node:fs'
import path from 'node:path'
import { expect, test } from 'vitest'
import { BOX_PROGRAM, BOX_SCRIPT } from '../../../src/code/git/box-program.ts'
import { GIT_ENV, gitCommands } from '../../../src/code/git/git-args.ts'

const src = path.join(import.meta.dirname, '../../../src')
const texts = fs
  .readdirSync(src, { recursive: true, encoding: 'utf8' })
  .filter((name) => /\.(?:ts|mjs|py)$/.test(name))
  .map((name) => {
    // Comments may name what they like.
    const text = fs
      .readFileSync(path.join(src, name), 'utf8')
      .replace(/^\s*(?:\/\/|\/?\*|#).*$/gm, '')
    return { name: name.split(path.sep).join('/'), text }
  })

// What only stands where a command line for Git is written.
const ARGUMENTS =
  /['"`](?:--porcelain\b|--literal-pathspecs|--git-dir|core\.(?:hooksPath|fsmonitor|quotePath)|update-index|commit-tree|update-ref|cat-file|for-each-ref|symbolic-ref|checkout-index|rev-parse|intent-to-add|hash-object|write-tree)/

test('U4-4a: for a folder only `git-args.ts` writes Git’s arguments, and nothing starts Git on it on this computer', () => {
  const writing = texts.filter(({ text }) => ARGUMENTS.test(text)).map(({ name }) => name)
  expect(writing.sort()).toEqual([
    'code/git/git-args.ts',
    // Only on Score's clean copies, never on a folder (U4-5d, `remote/static.test.ts`).
    ...['code/remote/clean-copy.ts', 'code/remote/new-commits.ts', 'code/remote/remote-git.ts'],
    // Not on a folder of Code: the vault, Score's own checkout, and today's `gitStatus`.
    ...[
      'domain/about.ts',
      // The same repository as `knowledge/git.ts`: whether it has a note, before the app deletes it (decision 238).
      'knowledge/git-deleted.ts',
      'knowledge/git.ts',
      // The same repository of Score's own: it looks whether an older copy is there.
      'knowledge/memory/git-look.ts',
      // What the settings of a project lead to: `git config --list`, and which repositories the index names: neither runs anything of them (decision 266).
      'runtimes/coding/agent-box/git-settings.ts',
      // The flags that a command on the person's list may have (decision 245): it reads them and starts nothing.
      'runtimes/coding/long-work/list-rule.ts',
      'workspace/git.ts',
    ],
  ])
  const code = texts.filter(({ name }) => /^(?:code\/|http\/code-)/.test(name))
  expect(code.length).toBeGreaterThan(9)
  // The program for the box names it; it is a text, and only the box gets it.
  const starting = code.filter(({ text }) =>
    /child_process|node-pty|start-process|workspace\/git\.ts/.test(text),
  )
  expect(starting.map(({ name }) => name)).toEqual([
    'code/git/box-program.ts',
    'code/remote/remote-git.ts',
  ])
  const given = texts.filter(({ text }) => /\bBOX_(?:PROGRAM|SCRIPT)\b/.test(text))
  expect(given.map(({ name }) => name).sort()).toEqual([
    'code/git/box-program.ts',
    'code/git/git-run.ts',
  ])
  const running = code.filter(({ text }) => /sandbox\.run\(/.test(text)).map(({ name }) => name)
  expect(running).toContain('code/git/git-run.ts')
})

test('every command has the arguments that always stand in front, before Git’s own word', () => {
  for (const [name, args] of Object.entries(gitCommands())) {
    const at = args.findIndex((arg, n) => !arg.startsWith('-') && args[n - 1] !== '-c')
    const front = args.slice(0, at)
    for (const wanted of [
      ...['--git-dir=.git', '--work-tree=.', '--literal-pathspecs', 'core.hooksPath=/dev/null'],
      ...['core.fsmonitor=false', 'core.pager=cat', 'safe.directory=*', 'submodule.recurse=false'],
      ...['protocol.allow=never', 'commit.gpgSign=false'],
    ])
      // `check-ignore` refuses this one, and gets names that begin with `./` instead (copies/copy-git.test.ts).
      // `statusThere` is for another worktree of the copy; the program names both folders in the environment (box-goal.ts).
      if (
        !(name === 'ignored' && wanted === '--literal-pathspecs') &&
        !(name === 'statusThere' && /^--(?:git-dir|work-tree)=/.test(wanted))
      )
        expect(front, name).toContain(wanted)
    // A path stands after `--` and nowhere else; the program in the box writes no option of its own.
    if (args.includes('{paths}')) expect(args.at(-2), name).toBe('--')
    expect(BOX_SCRIPT, name).toMatch(new RegExp(`['"]${name}['"]`))
  }
  expect(BOX_SCRIPT).not.toMatch(/['"]--?[a-z]/)
  expect(GIT_ENV).toMatchObject({
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_TERMINAL_PROMPT: '0',
    GIT_EDITOR: 'true',
  })
  expect(BOX_PROGRAM.slice(0, 2)).toEqual(['/usr/bin/env', '-i'])
  // Linux takes no longer argument than this.
  expect(Math.max(...BOX_PROGRAM.map((arg) => Buffer.byteLength(arg)))).toBeLessThan(128 * 1024)
})
