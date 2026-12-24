import { DEFAULT_ACTION_RULES } from '@score/contract'
import { expect, test } from 'vitest'
import { sortCall } from '../../src/runtimes/score/actions/kinds.ts'
import type { Place } from '../../src/runtimes/score/tools/types.ts'

// RT.U5-1, step B: how often the rules ask. These are the sixty commands of the review; 31 of them asked. The project's own programs
// ask only after words from outside, and then a yes for the job covers each of them.

const NET: Place = { sandbox: 'docker', network: true, folder: '/w' }

/** The programs of the project, by what a yes for the job covers. */
const PROJECT: Readonly<Record<string, string>> = {
  ...{ 'npm test': 'npm test', 'pnpm lint': 'pnpm lint', 'python3 -m pytest': 'python3' },
  ...{ 'python3 a.py': 'python3', 'node a.js': 'node', make: 'make', 'npm install': 'npm install' },
  ...{ 'pip install x': 'pip install', 'npx tsc --noEmit': 'npx tsc', 'prettier -w .': 'prettier' },
  ...{ 'cargo build': 'cargo build', 'uv run pytest': 'uv run pytest' },
}
/** Where it goes is only known when it runs. */
const ALWAYS = ['curl -sL "$URL"']
// prettier-ignore
const OTHERS = [
  "awk '{print $1}' a", 'tar xzf a.tgz', 'rm -rf build', 'rm tmp.txt', 'mkdir a && cd a', 'sed -n 1,5p a', "sed -n '/date/p' a",
  "sed 's/a/e/' a", "sed 's/the/x/' a", 'ls | sort | uniq -c', 'for f in *.md; do wc -l "$f"; done',
  'while read l; do echo $l; done < a', 'A=$(ls | wc -l); echo $A', 'X=1', 'test -f a && echo y', '[ -f a ]', '[[ -f a ]] && echo y',
  'cat <<EOF > a\nhi\nEOF', 'cat a 2>&1', 'git status --short', 'git stash', 'git config user.name', 'xxd a', 'env', 'node --version',
  'pandoc a.md -o a.pdf', 'comm a b', 'paste a b', 'nproc', 'uptime', 'ps aux', 'sqlite3 a "select 1"', 'pdftotext a', '(cd a && ls)',
  '{ ls; }', 'ls; # done', '# a comment\nls', 'if [ -d a ]; then ls a; fi', 'grep -r "DELETE" .', 'echo $((1+2))',
  'case $a in x) ls;; esac', 'f() { ls; }; f', 'curl -s https://x | jq .', 'curl -s "https://x?a=1&b=2"',
  'curl -H "Accept: x" https://x', 'source .venv/bin/activate', 'timeout 5 ls',
]

test('of sixty everyday commands one asks, and thirteen after words from outside', () => {
  const all = [...Object.keys(PROJECT), ...ALWAYS, ...OTHERS]
  expect(all).toHaveLength(60)
  const sorted = (command: string, outside: boolean) =>
    sortCall({ tool: 'shell', command, timeoutMs: 1 }, NET, { outside })
  const asks = (outside: boolean) =>
    all.filter((command) =>
      sorted(command, outside).kinds.some((kind) => {
        if (kind === 'money' || kind === 'unknown' || kind === 'code') return true
        return DEFAULT_ACTION_RULES[kind] !== 'do'
      }),
    )
  expect(asks(false)).toEqual(ALWAYS)
  expect(asks(true)).toEqual([...Object.keys(PROJECT), ...ALWAYS])
  const covered = Object.keys(PROJECT).map((command) => sorted(command, true).code.join())
  expect(covered).toEqual(Object.values(PROJECT))
})
