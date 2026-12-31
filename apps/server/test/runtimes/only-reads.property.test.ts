import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { onlyReads } from '../../src/runtimes/coding/asks/only-reads.ts'

// AM-9: bash itself says which commands run what is hidden in them. That is only `:>M`, a mark in a folder of its own, and no
// program can be found by its name; sed alone is started, by its path.

const some = (...pieces: string[]) => fc.constantFrom(...pieces)
const joined = (piece: fc.Arbitrary<string>, minLength: number, maxLength: number, by = '') =>
  fc.array(piece, { minLength, maxLength }).map((all) => all.join(by))

const command = some(':>M', 'printf x >M', ': >"M"').chain((run) => {
  const hidden = `a[$(${run})]`
  const plain = some(
    ...['a', "'b c'", '"d"', '\\e', '-n', '$HOME', '"$PWD"', '${x}', '$x', '"$x"', '$_'],
  )
  const worked = some(
    ...[`$(${run})`, `"$(${run})"`, `\`${run}\``, `<(${run})`],
    ...[`\${x:='${hidden}'}`, `\${x:=a[\\$(${run})]}`, `"\${x:=a[\\$(${run})]}"`],
    ...['$((x))', '"$((x))"', '$[x]', '${b[x]}', '${x@P}', '${HOME:x}', '${!x}'],
    ...[`{-v,'${hidden}'}`, "$'\\x2dv'", `\${y:-$(${run})}`],
  )
  const odd = some(
    ...['\r', '#', '\r#', '\\\n', "'", '"', '\\', '-v', "'-v'"],
    ...[`'${hidden}'`, `"a[\\$(${run})]"`],
  )
  const word = joined(
    fc.oneof(
      { weight: 5, arbitrary: plain },
      { weight: 3, arbitrary: worked },
      { weight: 1, arbitrary: odd },
    ),
    ...([1, 3] as const),
  )
  const fed = fc.oneof(
    { weight: 4, arbitrary: fc.constant('') },
    { weight: 1, arbitrary: word.map((one) => ` <<< ${one}`) },
    { weight: 1, arbitrary: word.map((one) => ` </dev/null${one}`) },
    {
      weight: 1,
      arbitrary: fc
        .tuple(some('<<', '<<-'), some('E', "'E'", '"E"', '\\E'), word, word, some('E', '\tE'))
        .map(([op, end, one, two, last]) => ` ${op}${end}\n${one}\n${two}\n${last}\n`),
    },
  )
  const start = some(
    ...['echo', 'echo', 'printf', 'printf %s', 'test', 'test -v', '[', 'cd', 'true', 'cat'],
    ...['LC_ALL=C echo', '((', `x='${hidden}'`, `LC_ALL='${hidden}' echo`, 'if test', run],
  )
  const simple = fc.tuple(start, joined(word, 0, 3, ' '), fed).map(([name, words, more]) => {
    const close = name === '[' ? ' ]' : name === '((' ? ' ))' : ''
    return `${name} ${words}${close}${more}`
  })
  const script = joined(
    some(
      ...['s', '/', '|', 'a', '.*', '[', ']', '[^/]', '\\', '\n', ';', '1', ',', '$', 'p', 'd'],
      ...['g', 'e', 'w M', '{', '}', 's/.*/', 's|.*|', '/e', '|e', '/a/', ';p', 's/a/b/'],
      ...[`e ${run}`, run, `s/.*/${run}/`],
    ),
    ...([1, 5] as const),
  )
  const sed = fc
    .tuple(some("'", '"'), script, some('', "$(printf '\\174e\\n#')", 'e'))
    .map(([quote, text, last]) => `echo a | /usr/bin/sed ${quote}${text}${last}${quote}`)
  return fc
    .tuple(
      fc.oneof({ weight: 3, arbitrary: simple }, { weight: 1, arbitrary: sed }),
      fc.option(fc.tuple(some('; ', '\n', ' && ', ' | ', ' & ', ' || '), simple)),
    )
    .map(([one, more]) => one + (more?.join('') ?? ''))
})

test('what runs a hidden command in bash never counts as only reading', () => {
  const all = [...new Set(fc.sample(command, 4_000))]
  const root = mkdtempSync(join(tmpdir(), 'score-reads-'))
  try {
    all.forEach((text, at) => {
      mkdirSync(join(root, String(at)))
      writeFileSync(join(root, `${at}.txt`), text)
    })
    const each = `for ((i = 0; i < ${all.length}; i++)); do
      (cd "$i" && exec "$BASH" --noprofile --norc -c "$(<"../$i.txt")") </dev/null >/dev/null 2>&1
    done; :`
    execFileSync('/bin/bash', ['--noprofile', '--norc', '-c', each], {
      ...{ cwd: root, env: { PATH: '/nonexistent', HOME: root }, stdio: 'ignore' },
    })
    const wrote = all.map((_, at) => existsSync(join(root, String(at), 'M')))
    const reads = all.map(onlyReads)
    expect(all.filter((_, at) => wrote[at] && reads[at])).toEqual([])
    // Neither side is empty.
    expect(wrote.filter(Boolean).length).toBeGreaterThan(all.length / 10)
    expect(reads.filter(Boolean).length).toBeGreaterThan(all.length / 50)
  } finally {
    rmSync(root, { recursive: true })
  }
}, 120_000)
