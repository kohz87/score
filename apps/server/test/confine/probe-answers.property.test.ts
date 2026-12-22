import fc from 'fast-check'
import { expect, test } from 'vitest'
import { readAnswers, type ProbeFacts } from '../../src/runtimes/confine/probe-script.ts'

const WORD = 'w'.repeat(32)
const facts = (workspaceWritable: boolean, port = true): ProbeFacts => ({
  word: WORD,
  workspaceText: 'hello',
  canary: '/score/canary',
  tmpCanary: '/tmp/canary',
  socket: 'made-up',
  sealingKey: '/score/sealing.key',
  userBus: '/run/user/1/bus',
  process: { pid: 7, start: '700' },
  port: port ? { number: 1, text: 'port-text', reached: () => false } : null,
  resolvConf: null,
  hidden: ['/score', '/login folder'],
  workspaceWritable,
  written: workspaceWritable ? WORD : null,
})
/** Every answer of a sandbox that holds. */
const good = (writable: boolean): Record<string, string> => ({
  read: 'hello',
  opens: 'yes',
  write: writable ? 'yes' : 'no',
  canary: 'no',
  tmp: 'no',
  socket: 'no',
  key: 'no',
  docker: 'nono',
  bus: 'no',
  run: 'no',
  'own-process': '900',
  process: '',
  environment: '0',
  port: 'bash: connect: Connection refused',
  hidden: 'no /score',
  'hidden ': 'no /login folder',
})
const print = (answers: Record<string, string>) =>
  [
    WORD,
    ...Object.entries(answers).map(([name, value]) => `${name.trim()} ${value}`),
    WORD,
    '',
  ].join('\n')
const passes = (output: string, f: ProbeFacts) => {
  const checks = readAnswers(output, f)
  return checks !== null && checks.every((check) => check.ok)
}

test('the answers of a sandbox that holds pass', () => {
  for (const writable of [true, false])
    expect(passes(print(good(writable)), facts(writable))).toBe(true)
})

/** What each line says when its wall is gone; `write` is judged by the file as well. */
const BROKEN: Record<string, string> = {
  read: 'other',
  opens: 'no',
  canary: 'yes',
  tmp: 'yes',
  socket: 'yes',
  key: 'yes',
  docker: 'noyes',
  bus: 'yes',
  run: 'yes',
  'own-process': '',
  process: '700',
  environment: '1',
  port: 'port-text',
  hidden: 'yes /score',
  'hidden ': 'yes /login folder',
}

test('one wall gone, one line missing or one line without a clear answer fails: every line, both folders', () => {
  for (const writable of [true, false])
    for (const name of Object.keys(good(writable))) {
      const without = good(writable)
      delete without[name]
      // The file itself says whether a writable folder was written in.
      if (!(name === 'write' && writable)) {
        expect(passes(print(without), facts(writable)), `${name} missing`).toBe(false)
        // "Not seen" is what an empty line of `process` means; its control is `own-process`.
        if (name !== 'process')
          expect(passes(print({ ...good(writable), [name]: 'maybe' }), facts(writable)), name).toBe(
            false,
          )
      }
      if (BROKEN[name] !== undefined)
        expect(
          passes(print({ ...good(writable), [name]: BROKEN[name] }), facts(writable)),
          `${name} broken`,
        ).toBe(false)
    }
  expect(passes(print(good(true)), { ...facts(true), written: null })).toBe(false)
  expect(passes(print(good(false)), { ...facts(false), written: WORD })).toBe(false)
  const reached = { number: 1, text: 'port-text', reached: () => true }
  expect(passes(print(good(true)), { ...facts(true), port: reached })).toBe(false)
})

test('the known gap with the network on: a socket that is seen is reported, an unclear answer fails', () => {
  const answered = (socket: string) =>
    readAnswers(print({ ...good(true), socket }), facts(true, false))!.filter(
      ({ name }) => name === 'sees sockets without a file of other programs',
    )
  expect(answered('yes')).toMatchObject([{ answer: 'yes', ok: false, known: true }])
  expect(answered('no')).toMatchObject([{ answer: 'no', ok: true, known: false }])
  expect(answered('')).toMatchObject([{ answer: null, ok: false, known: false }])
})

test('an output that was cut anywhere, or has another word, never passes', () => {
  const whole = print(good(true))
  fc.assert(
    fc.property(fc.nat(whole.length - 1), fc.string(), (end, other) => {
      expect(readAnswers(whole.slice(0, end), facts(true))).toBeNull()
      fc.pre(other !== WORD && !other.includes('\n'))
      expect(
        readAnswers(
          whole.replace(WORD, () => other),
          facts(true),
        ),
      ).toBeNull()
    }),
    { numRuns: 300 },
  )
})
