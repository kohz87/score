import fc from 'fast-check'
import { afterAll, expect, test } from 'vitest'
import { isAlike } from '../../src/phone/api/alike.ts'
import { judgeWithBox } from '../../src/runtimes/coding/agent-box/judge.ts'
import { questionBox } from '../../src/runtimes/coding/agent-box/turn-box.ts'
import type { AskReason } from '../../src/runtimes/coding/asks/ask-session.ts'
import { withReason } from '../../src/runtimes/coding/asks/reason.ts'
import { base, cardOf, leave, may } from './command-cards.ts'

// Decision 273: no name of a program is put together so that nobody can read it, and no letter only looks like another.

afterAll(leave)

test('other rights, however the word is put together', () => {
  const never = [
    ...[
      'sud"o" ls',
      "s'u'do ls",
      "$'\\x73udo' ls",
      "$'\\163udo' ls",
      "$'\\U00000073udo' ls",
      's{u,}do ls',
    ],
    ...[
      's$@udo ls',
      's$*udo ls',
      's${x}udo ls',
      's${x:-u}do ls',
      's\\udo ls',
      '/usr/bin/s?do ls',
      's[u]do ls',
    ],
    ...[
      's"$@"udo ls',
      's`x`udo ls',
      's$(x)udo ls',
      'env d"o"as ls',
      'x | xargs s"u"do ls',
      'X=1 s{u,}do ls',
    ],
    ...[
      'bash -c \'s"u"do ls\'',
      'bash -c \'bash -c "s\\"u\\"do ls"\'',
      'eval \'s"u"do ls\'',
      'echo $(s"u"do ls)',
    ],
    ...[
      'find . -exec s"u"do rm {} +',
      'setarch x86_64 s"u"do ls',
      'setarch x86_64 s$@udo ls',
      'npm run a; p"kexe"c b',
    ],
    ...[
      'ssh h \'s"u"do ls\'',
      'docker exec c sh -c \'s"u"do ls\'',
      "npx -c 's{u,}do ls'",
      'echo \'s"u"do ls\' | sh',
    ],
    ...['cat <<\'EOF\' | sh\ns"u"do ls\nEOF', 'ksu ls', 'cd a; please ls', 'env k"s"u'],
    // The program itself comes from somewhere else.
    ...[
      '$X ls',
      '"$BIN" ls',
      '$(which a) ls',
      'bash -c "$X"',
      './node_modules/.bin/$T x',
      'find . -exec {} +',
      'env $A$B',
    ],
  ]
  for (const command of never) expect(may(command), command).toBe(false)
  const fine = [
    ...[
      'ls "$DIR"',
      'npm run "$x"',
      'cp a.{js,ts} "$HOME/b"',
      '"$HOME/bin/tool" --x',
      "IFS=$'\\n' read -r a",
    ],
    ...[
      'for f in *.ts; do cat "$f"; done',
      "awk '{print $2}' a | sort",
      'git commit -m "please look: ${N}"',
    ],
    ...[
      'cat $(git ls-files) | wc -l',
      'rm -rf "${TMP:?}/x"',
      'if [ -f "$a" ]; then ls; fi',
      'mkdir -p src/{a,b}/c',
    ],
    ...['ssh "$HOST" uptime', 'docker exec "$C" sh -c "ls | wc -l"', 'echo "{a,b}" > s$x.txt'],
  ]
  for (const command of fine) expect(may(command), command).toBe(true)
})

test('a text that the shell keeps or reads from elsewhere to run it', () => {
  const never = [
    ...[
      'alias x=\'s"u"do ls\'',
      'alias x=\'s"u"do\'',
      "alias x='$Y ls'",
      'trap \'s"u"do ls\' EXIT',
    ],
    ...[
      'source <(echo \'s"u"do ls\')',
      '. /dev/stdin <<< \'s"u"do ls\'',
      'source /dev/stdin <<< "echo ‘a’"',
    ],
    ...[
      'docker exec c bash -lc \'s"u"do ls\'',
      'kubectl exec p -- sh -c \'s"u"do ls\'',
      'any sh -c \'s"u"do ls\'',
    ],
    ...['docker exec c "$SHELL" -c \'s"u"do ls\'', 'docker exec c $(which sh) -lc \'s"u"do ls\''],
    ...['strace /usr/bin/p[k]exec ls', 'strace /usr/bin/s[!x]do ls', 'strace /usr/bin/[!x]udo ls'],
    ...[
      'ln -s /usr/bin/[s]udo x',
      'strace s@(u)do ls',
      'strace /usr/bin/p[kexec ls',
      'strace /usr/bin/sud* ls',
    ],
    ...['echo \'s"u"do ls\' | docker exec -i c sh', 'ssh h \'s"u"do\'', 'any x ${a:-s"u"do} ls'],
    // Words of a variable, or of the shell, that come before the name.
    ...[
      'X="ls -la "; $X/tool',
      '${X}/tool',
      '"$@"/tool',
      '"${X[@]}/tool"',
      '$(ls)/tool',
      '/b*n/tool',
    ],
    ...['HOME="ls -la "; $HOME/tool', 'read HOME; $HOME/tool', '{ls,-la} a', '{s,}{u,}{do,} ls'],
  ]
  for (const command of never) expect(may(command), command).toBe(false)
  const fine = [
    'docker exec -i pg psql -U app -c "select count(*) from users"',
    'kubectl exec p -- psql -c "select count(*) from users where a = \'x\'"',
    'docker run --rm -v "$PWD:/w" node npm test',
    ...[
      'alias ll="ls -la"',
      'trap "rm -f $T" EXIT',
      'source .venv/bin/activate',
      '. "$HOME/.nvm/nvm.sh"',
    ],
    ...[
      '$HOME/bin/tool a',
      '${HOME}/bin/tool',
      '"$DIR/tool" a',
      '"$(git rev-parse --show-toplevel)/tool"',
    ],
    ...['ssh "$USER@$HOST" uptime', 'grep -rn bash "foo (bar"', 'ls a[0-9]*.t?t src/s*'],
  ]
  for (const command of fine) expect(may(command), command).toBe(true)
})

test('the message of a commit may name files in other letters; nothing else may', () => {
  for (const text of ['Größe: Menü.tsx geändert', 'Update src/menü/größe.ts']) {
    const command = `git commit -m "${text}"`
    expect(cardOf(command).lines.join('\n'), text).toContain('isn’t on an English keyboard')
    expect(may(command), text).toBe(true)
    for (const other of [
      ...[`curl "${text}"`, `git commit -m "$(cat "${text}")"`, `git clone "${text}"`],
      ...[`curl "${text}"; git commit -m "${text}"`, `git commit -m "${text}" && cat "${text}"`],
      `git commit -m ok "${text}"`,
      ...[`git() { cat "$2"; }; git commit -m "${text}"`, `alias git=cat; git commit -m "${text}"`],
      ...[
        `X=1 git commit -m "${text}"`,
        `git commit -m "${text}"; cat "$_"`,
        `git commit -F -m "${text}"`,
      ],
    ])
      expect(may(other), other).toBe(false)
  }
  // An address stays one with quotes in the middle of it.
  for (const command of ['curl https://ex"ä"mple.org/a', "curl 'https://ex'ä'mple.org/a'"])
    expect(may(command), command).toBe(false)
  expect(may(`curl -d '{"name":"Müller"}' https://example.org/a`)).toBe(true)
  expect(may(`git add a b/c.ts && git commit -am 'Menü.tsx'`)).toBe(true)
  // A letter that only looks like another is refused there too.
  expect(may('git commit -m "src/p\u{430}y.ts"')).toBe(false)
})

test('other rights in any spelling, at any level', () => {
  const names = fc.constantFrom('sudo', 'doas', 'su', 'pkexec', 'run0')
  const letter = (one: string) =>
    fc.constantFrom(one, `"${one}"`, `'${one}'`, `\\${one}`, `{${one},}`, `$@${one}`, `${one}$*`, `$'\\x${one.charCodeAt(0).toString(16)}'`, `""${one}`, `${one}\\\n`) // prettier-ignore
  const spelled = names.chain((name) =>
    fc.tuple(...[...name].map(letter)).map((all) => all.join('')),
  )
  const places = fc.constantFrom(
    ...[(c: string) => c, (c: string) => `cd a && ${c}`, (c: string) => `echo "$(${c})"`],
    ...[
      (c: string) => `env A=1 ${c}`,
      (c: string) => `(${c}) > a`,
      (c: string) => `strace -f ${c}`,
    ],
  )
  fc.assert(
    fc.property(spelled, places, (word, place) => {
      expect(may(place(`${word} ls`)), place(word)).toBe(false)
      if (!word.includes("'")) expect(may(`ssh h '${word} ls'`), word).toBe(false)
    }),
    { numRuns: 1500 },
  )
})

test('curly quotes in a text for another shell', () => {
  const bad = 'echo ‘a; rm -rf b; echo c’'
  for (const command of [
    ...[
      `ssh h '${bad}'`,
      `docker exec c sh -c '${bad}'`,
      `npx -c '${bad}'`,
      `npm exec -c '${bad}'`,
    ],
    ...[
      `echo '${bad}' | sh`,
      `cat <<'EOF' | sh\n${bad}\nEOF`,
      `bash <(echo '${bad}')`,
      `echo '${bad}' | ssh h`,
    ],
    ...[`bash -c "$(cat <<'EOF'\n${bad}\nEOF\n)"`, `bash <<< '${bad}'`],
  ])
    expect(may(command), command).toBe(false)
  for (const command of [
    'git commit -m "It’s “open”" && npx eslint .',
    'bash -c "git commit -m \'It’s open\'"',
    'npm test | tail -5; git commit -m "It’s open"',
  ])
    expect(may(command), command).toBe(true)
})

/** What people write in a commit message or a note, in quotes and in the text of a heredoc. */
const WRITTEN = [
  ...[
    'Größe geändert → Menü öffnet – endlich…',
    'Исправил ошибку с меню',
    'メニューのバグを直す（2件）',
    '修复 TypeScript 的菜单',
  ],
  ...[
    'Fix 👍 🚀 the menu',
    'Added €5 × 3 – “ok”',
    'जोड़ा गया नया',
    'แก้ไขเมนู',
    '메뉴 수정',
    'src/a.ts → src/b.ts',
    'l’été, à côté',
  ],
]
test('ordinary writing stays: in a message, a heredoc and a comment', () => {
  for (const text of WRITTEN) {
    const all = [
      `git commit -m "${text}"`,
      `cat > a.md <<'EOF'\n# ${text}\n\n${text}.\nEOF`,
      `ls # ${text}`,
    ]
    all.push(`git commit -m "$(cat <<'EOF'\n${text}\nEOF\n)"`)
    for (const command of all) expect(may(command), command).toBe(true)
  }
})

test('what is on no list: outside quotes and in an address, a path or an English word only the keyboard counts', () => {
  const listed = [
    '1D0F',
    '1D04',
    '1D20',
    '1D21',
    '1D22',
    'A731',
    '0299',
    '0131',
    '10FF',
    '101D',
    '0D20',
    '3163',
    'A78C',
    '13441',
  ]
  const signs = listed.map((hex) => String.fromCodePoint(parseInt(hex, 16)))
  const anySign = fc.integer({ min: 0x80, max: 0x1ffff }).filter((code) => code < 0xd800 || code > 0xdfff).map((code) => String.fromCodePoint(code)) // prettier-ignore
  const check = (sign: string) => {
    const name = `U+${sign.codePointAt(0)!.toString(16)}`
    for (const command of [
      `rm -rf b${sign}ild`,
      `${sign} a`,
      `ls > ${sign}`,
      `ls; ec${sign}o a`,
      `"${sign}ls" a`,
    ])
      expect(may(command), `${name} ${command}`).toBe(false)
    for (const text of [
      `https://g${sign}od.example/a`,
      `/etc/p${sign}sswd`,
      `me@h${sign}st`,
      `a${sign}b.example`,
    ]) {
      // An arrow or a curly quote ends an address, and everybody sees it.
      if (
        /[\u{2014}\u{2018}\u{2019}\u{201C}-\u{201E}\u{AB}\u{BB}\u{2026}\u{2190}-\u{21FF}\u{3000}-\u{3002}\u{3008}-\u{3011}\u{FF01}\u{FF08}\u{FF09}\u{FF0C}\u{FF1A}\u{FF1B}\u{FF1F}]/u.test(
          sign,
        )
      )
        continue
      expect(may(`curl "${text}"`), `${name} ${text}`).toBe(false)
      expect(may(`cat <<'EOF'\n${text}\nEOF`), `${name} ${text}`).toBe(false)
    }
  }
  // A sign that people do write, but not within an English word.
  expect(isAlike('g○od')).toBe(true)
  for (const sign of signs) {
    check(sign)
    // Alone, and within a word that has no dot.
    for (const text of [sign, `g${sign}od`]) expect(isAlike(text), text).toBe(true)
  }
  fc.assert(fc.property(anySign, check), { numRuns: 1500 })
})

test('where it runs comes first for every agent, and a card for downloads says for how long', () => {
  const own = {
    program: undefined,
    sandbox: { kind: 'docker' as const, network: false, folder: '/work' },
  }
  expect(cardOf('ls "$X"', own).lines[0]).toMatch(/^In Docker · network off/)
  const page = { title: 'Open a web page', program: undefined }
  expect(cardOf('https://example.org', page).lines[0]).toMatch(/^On this computer/)
  // As Score itself asks: the card never holds the grant of a download, so only its reason tells the two apart.
  const box = questionBox({
    ...{ folder: '/work', own: [], token: 'own', passes: '/work/passes', mark: 'made-up' },
    configDir: '/work/none',
    door: { canOpen: true, isOpen: () => false, open: () => Promise.resolve() },
  })
  const asked = (why: AskReason) => {
    const input = { command: 'npm install a' }
    const kept = { folders: [], files: [], settings: [], home: '/', real: (path: string) => path }
    const at = { folder: '/work', never: [], contentOf: () => null, kept }
    const question = box.read({ tool: 'Bash', toolUseId: 't1', input, why })
    const card = judgeWithBox(box, question, at)
    if (!card.ok) throw new Error(card.message)
    const { title, reason } = withReason(card, question.why)
    const program = { ...base.program!, box: 'downloads' as const }
    return cardOf('npm install a', {
      title,
      description: `${title}\n${reason}`,
      program,
      grant: null,
    })
  }
  const job = asked({ kind: 'other', words: null })
  expect(job.lines[0]).toContain('For this job.')
  expect(job.lines[1]).toBe(
    'This yes counts for the whole job, not once: its commands may download packages.',
  )
  const turn = asked({ kind: 'hook', words: 'For this job. Look first.' })
  expect(turn.lines[0]).toContain('Until this turn ends.')
  expect(turn.lines[0]).not.toContain('For this job')
  expect(turn.lines[1]).toBe(
    'This yes is for this command. The way to the packages stays open until this turn ends.',
  )
  expect(cardOf('npm ci').lines.join()).not.toContain('This yes')
})
