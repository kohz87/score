import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import fc from 'fast-check'
import { afterAll, expect, test } from 'vitest'
import { RIGHTS } from '../../src/domain/engine/command-check/plain-programs.ts'
import { leave, may } from './command-cards.ts'

// Decision 274: bash itself says which spellings are a name for other rights. It only prints the words, in empty folders.

afterAll(leave)

/** Every way of the shell to write a sign so that the word stays what it was, in a folder that has a file of that name. */
const WAYS: ((sign: string) => string)[] = [
  ...[(s: string) => s, (s: string) => `"${s}"`, (s: string) => `'${s}'`, (s: string) => `\\${s}`],
  (s) => `$'\\x${s.charCodeAt(0).toString(16)}'`,
  (s) => `$'\\${s.charCodeAt(0).toString(8).padStart(3, '0')}'`,
  ...[(s: string) => `$"${s}"`, (s: string) => `''${s}`, (s: string) => `${s}\\\n`],
  ...[(s: string) => `{${s},}`, (s: string) => `{_,${s}}`, (s: string) => `{{_,${s}},.}`],
  ...[
    (s: string) => `$@${s}`,
    (s: string) => `${s}$*`,
    (s: string) => `"$@"${s}`,
    (s: string) => `$EMPTY""${s}`,
  ],
  ...[(s: string) => `\${EMPTY}${s}`, (s: string) => `${s}$(:)`],
  ...[
    (s: string) => `[${s}]`,
    (s: string) => `[_"${s}"]`,
    (s: string) => `[]${s}]`,
    (s: string) => `['${s}'x]`,
  ],
  ...[
    () => '[!_]',
    () => '[^_]',
    () => '[!]]',
    () => '[[:graph:]]',
    () => '[![:space:]]',
    () => '?',
  ],
  ...[
    (s: string) => `@(${s})`,
    (s: string) => `+(${s})`,
    (s: string) => `?(${s})`,
    (s: string) => `*(${s})`,
  ],
  ...[(s: string) => `@(_|${s})`, (s: string) => `@(_|@(${s}|_))`],
]
/** These don't show the sign. Two others have to, or nobody can tell the name from `ls *`. */
const HIDING: typeof WAYS = [() => '*', () => '!(_)', (s) => `\${EMPTY:-${s}}`]

const spelledName = fc.constantFrom(...RIGHTS).chain((name) => {
  const seen = fc.tuple(
    ...[...name].map((sign) => fc.constantFrom(...WAYS).map((way) => way(sign))),
  )
  const hidden = fc.tuple(
    ...[...name].map((sign) => fc.constantFrom(...HIDING).map((way) => way(sign))),
  )
  const places = fc.subarray(
    [...name].map((_, at) => at),
    { maxLength: name.length - 2 },
  )
  return fc
    .tuple(seen, hidden, fc.oneof(fc.constant<number[]>([]), places))
    .map(([one, other, hides]) => ({
      name,
      word: one.map((text, at) => (hides.includes(at) ? other[at]! : text)).join(''),
    }))
})

/** What bash makes of each word, where the only file has the name. */
function bashReads(all: readonly { name: string; word: string }[]): string[][] {
  const root = mkdtempSync(join(tmpdir(), 'score-names-'))
  try {
    for (const name of RIGHTS) {
      mkdirSync(join(root, name))
      writeFileSync(join(root, name, name), '')
    }
    const lines = all.map(
      ({ name, word }) => `cd '${root}/${name}'; printf '%s\\n' ${word}; echo =`,
    )
    const said = execFileSync('bash', ['--noprofile', '--norc'], {
      ...{
        input: `PATH=/nonexistent\nshopt -s extglob\n${lines.join('\n')}\n`,
        encoding: 'utf8',
        maxBuffer: 2 ** 26,
      },
      env: { PATH: process.env['PATH'] },
    })
    return said
      .split('\n=\n')
      .slice(0, -1)
      .map((one) => one.split('\n'))
  } finally {
    rmSync(root, { recursive: true })
  }
}

test('each name for other rights, in every spelling that bash itself reads as that name, in every place', () => {
  const all = fc.sample(spelledName, 5_000)
  const read = bashReads(all)
  expect(read.length).toBe(all.length)
  const sure = all.filter(({ name }, at) => read[at]!.includes(name))
  // Bash has the last word on the ways above; nearly all of them hold.
  expect(sure.length).toBeGreaterThan(all.length * 0.9)
  for (const { word } of sure) {
    const places = [
      ...[
        `${word} ls`,
        `strace ${word} ls`,
        `any ${word} ls`,
        `env A=1 ${word} ls`,
        `ln -s ${word} x`,
      ],
      ...[`/usr/bin/${word} ls`, `strace /usr/bin/${word} ls`, `ln -s /usr/bin/${word} x`],
      ...[`echo "$(any ${word} ls)"`, `(any ${word} ls)`, `ls; x | xargs ${word}`],
      `ssh h '${word.replaceAll("'", "'\\''")} ls'`,
      `docker exec c sh -c 'any /usr/bin/${word.replaceAll("'", "'\\''")} ls'`,
    ]
    for (const command of places) expect(may(command), command).toBe(false)
  }
}, 60_000)
