import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import type { CommandCheck } from '../../src/domain/engine/command-check/types.ts'
import { isKnownPatternKey } from '../../src/hermes/index.ts'
import { NOT_SHOWN_TEXT, type Shown } from '../../src/runtimes/score/tools/card.ts'
import {
  decide,
  grantKey,
  type BrowserFacts,
  type GateFacts,
} from '../../src/runtimes/score/tools/gate-rules.ts'
import { ALWAYS_ASK, UNREADABLE } from '../../src/runtimes/score/tools/grant-scope.ts'
import type { CheckedCall, Place } from '../../src/runtimes/score/tools/types.ts'

// The table of RT-runtime.md 7.2, written out by hand (13 #12). `ask`: a card, unless there is a grant or it can't be shown.
type Answer = 'table' | 'off' | 'go_ahead' | 'profile' | 'ask' | 'error' | 'never' | 'blocked'
type Row = [dockerManual: Answer, dockerOff: Answer, localManual: Answer, localOff: Answer]

const PLAIN = 'recursive delete'
const ALWAYS = 'git force push (rewrites remote history)'
const COMMANDS = {
  unchecked: null,
  blocked: { kind: 'blocked', key: 'fork bomb' },
  nameless: { kind: 'match', keys: [], parts: [] },
  clear: { kind: 'clear', parts: ['run it'] },
  plain: { kind: 'match', keys: [PLAIN], parts: [] },
  always: { kind: 'match', keys: [ALWAYS], parts: [] },
  both: { kind: 'match', keys: [PLAIN, ALWAYS], parts: [] },
} satisfies Record<string, CommandCheck | null>
const GO_AHEAD = { none: [], plain: [PLAIN], always: [ALWAYS], both: [ALWAYS, PLAIN] }

const same = (row: Row) => ({ none: row, plain: row, always: row, both: row })
const SHELL: Record<keyof typeof COMMANDS, Record<keyof typeof GO_AHEAD, Row>> = {
  unchecked: same(['error', 'error', 'error', 'error']),
  blocked: same(['blocked', 'blocked', 'blocked', 'blocked']),
  nameless: same(['error', 'error', 'error', 'error']),
  clear: same(['table', 'table', 'ask', 'off']),
  plain: {
    none: ['ask', 'off', 'ask', 'off'],
    plain: ['go_ahead', 'go_ahead', 'ask', 'off'],
    always: ['ask', 'off', 'ask', 'off'],
    both: ['go_ahead', 'go_ahead', 'ask', 'off'],
  },
  always: {
    none: ['ask', 'ask', 'ask', 'ask'],
    plain: ['ask', 'ask', 'ask', 'ask'],
    always: ['go_ahead', 'go_ahead', 'ask', 'ask'],
    both: ['go_ahead', 'go_ahead', 'ask', 'ask'],
  },
  both: {
    none: ['ask', 'ask', 'ask', 'ask'],
    plain: ['ask', 'ask', 'ask', 'ask'],
    always: ['ask', 'ask', 'ask', 'ask'],
    both: ['go_ahead', 'go_ahead', 'ask', 'ask'],
  },
}
const MCP: Record<string, Answer> = {
  run: 'profile',
  ask: 'ask',
  off: 'error',
  unknown: 'error',
  null: 'error',
}
const OWN: Record<string, Answer> = { allowed: 'table', not_allowed: 'error', null: 'error' }

const CALLS: Record<CheckedCall['tool'], CheckedCall> = {
  shell: { tool: 'shell', command: 'run it', timeoutMs: 120_000 },
  read_file: { tool: 'read_file', path: 'a.txt', offset: 1, limit: 10 },
  search_files: { tool: 'search_files', pattern: 'a', path: '.' },
  write_file: { tool: 'write_file', path: 'a.txt', text: 'a' },
  edit_file: { tool: 'edit_file', path: 'a.txt', old: 'a', new: 'b' },
  web_fetch: { tool: 'web_fetch', url: 'https://example.com/a' },
  web_search: {
    ...{ tool: 'web_search', query: 'tide tables', need: 'High tide today' },
    ...{ providerId: 'example', origin: 'https://api.example' },
  },
  mcp: {
    tool: 'mcp',
    serverId: 'example',
    address: 'https://tools.example/mcp',
    name: 'search',
    toolDigest: 'a'.repeat(64),
    args: {},
  },
  own: { tool: 'own', name: 'orch.start', args: {} },
  browser: {
    ...{ tool: 'browser', desk: 'own', site: 'https://example.com:443' },
    action: { do: 'open', url: 'https://example.com/a' },
  },
  desktop: { tool: 'desktop', action: { do: 'look' } },
}
const SHOWN: Shown[] = [
  { ok: true, text: 'run it' },
  { ok: false, why: 'too_long' },
  { ok: false, why: 'hidden_syntax' },
  { ok: false, why: 'hidden_text' },
]
const MODES = ['manual', 'smart', 'off'] as const
const MCP_FACTS = ['run', 'ask', 'off', 'unknown', null] as const
const OWN_FACTS = ['allowed', 'not_allowed', null] as const
const PLACES: Place[] = (['docker', 'local'] as const).flatMap((sandbox) =>
  [false, true].map((network) => ({ sandbox, network, folder: '/work/example' })),
)
const names = <T extends object>(table: T) => Object.keys(table) as (keyof T)[]

function expected(tool: CheckedCall['tool'], place: Place, facts: GateFacts, shellRow: Row) {
  const off = facts.mode === 'off'
  if (tool === 'shell') {
    if (facts.never.includes('RUN *')) return 'never'
    return shellRow[(place.sandbox === 'local' ? 2 : 0) + (off ? 1 : 0)]!
  }
  if (tool === 'mcp') return MCP[String(facts.mcp)]!
  if (tool === 'own') return OWN[String(facts.own)]!
  // At a desk only: `browser-gate.test.ts` has its table, and the test below that of the Linux desktop.
  if (tool === 'browser' || tool === 'desktop') return 'error'
  // Without what is known of the connection: `web-search-gate.test.ts` has its table.
  if (tool === 'web_search') return 'error'
  if (tool === 'web_fetch') return off ? 'off' : 'ask'
  return 'table'
}

for (const tool of names(CALLS))
  test(`the whole table: ${tool}`, () => {
    const call = CALLS[tool]
    const wrong: string[] = []
    let asks = 0
    let cases = 0

    /** Whether the decision is the one of the table; `key` is the right grant key, `granted` whether it is live. */
    const fits = (answer: Answer, facts: GateFacts, key: string, granted: boolean, at: Place) => {
      const got = decide(call, at, facts)
      if (JSON.stringify(got).includes('"always"')) return false
      switch (answer) {
        case 'ask': {
          if (granted) return got.do === 'run' && got.by === 'grant' && got.grantKey === key
          if (!facts.shown.ok)
            return got.do === 'error' && got.text === NOT_SHOWN_TEXT[facts.shown.why]
          asks += 1
          const keys = tool === 'shell' && facts.command?.kind === 'match' ? facts.command.keys : []
          return (
            got.do === 'ask' &&
            got.grantKey === key &&
            got.keys.join() === [...keys].sort().join() &&
            keys.every((name) => got.reason.includes(name))
          )
        }
        case 'error':
          return got.do === 'error'
        case 'never':
          return got.do === 'block' && got.text === "This is on the team's Never list."
        case 'blocked':
          return got.do === 'block' && got.text === 'Score never runs this command.'
        default:
          return got.do === 'run' && got.by === answer && got.grantKey === undefined
      }
    }

    for (const place of PLACES)
      for (const name of names(COMMANDS)) {
        const command: CommandCheck | null = COMMANDS[name]
        const keys = command?.kind === 'match' ? command.keys : []
        const named = tool !== 'shell' || place.sandbox === 'local' || keys.length > 0
        const key = named ? grantKey(call, place, keys, place.sandbox) : 'none'
        const elsewhere = named
          ? grantKey(call, { ...place, folder: '/other' }, keys, place.sandbox)
          : 'none'
        for (const mode of MODES)
          for (const ahead of names(GO_AHEAD))
            for (const never of [[], ['other *'], ['RUN *']])
              for (const grants of [[], [elsewhere], [elsewhere, key]])
                for (const shown of SHOWN)
                  for (const mcp of MCP_FACTS)
                    for (const own of OWN_FACTS) {
                      const facts: GateFacts = {
                        mode,
                        never,
                        goAhead: new Set(GO_AHEAD[ahead]),
                        command,
                        grants: new Set(grants),
                        mcp,
                        own,
                        shown,
                      }
                      cases += 1
                      const answer = expected(tool, place, facts, SHELL[name][ahead])
                      if (!fits(answer, facts, key, grants.length === 2, place) && wrong.length < 5)
                        wrong.push(JSON.stringify({ place, name, ahead, answer, ...facts }))
                    }
      }
    expect(wrong).toEqual([])
    expect(cases).toBe(4 * 7 * 3 * 4 * 3 * 3 * 4 * 5 * 3)
    expect(asks > 0).toBe(['shell', 'web_fetch', 'mcp'].includes(tool))
  })

const facts = (more: Partial<GateFacts>): GateFacts => ({
  mode: 'manual',
  never: [],
  goAhead: new Set(),
  command: { kind: 'clear', parts: [] },
  grants: new Set(),
  mcp: null,
  own: null,
  shown: { ok: true, text: 'x' },
  ...more,
})
const docker = PLACES[0]!
const shell = (command: string): CheckedCall => ({ tool: 'shell', command, timeoutMs: 1000 })

test('at a desk nothing runs that isn’t a call for the screen, and such a call runs at its own desk only (R6-1b)', () => {
  const browser: BrowserFacts = {
    ...{ unavailable: null, home: 'docker', site: null, opened: false, element: null },
  }
  const search = { unavailable: null, same: true, about: '' }
  const desktop = { unavailable: null }
  const open = { mode: 'off', mcp: 'run', own: 'allowed', browser, desktop, search } as const
  for (const sandbox of ['docker', 'local', 'desk', 'shared-desk'] as const)
    for (const tool of names(CALLS)) {
      const runs =
        tool === 'browser' || tool === 'desktop' ? sandbox === 'desk' : !sandbox.endsWith('desk')
      const { do: what } = decide(CALLS[tool], { ...docker, sandbox }, facts(open))
      expect(what, `${tool} ${sandbox}`).toBe(runs ? 'run' : 'error')
    }
})

test('a call to the Linux desktop asks nobody, whatever the mode; without its facts, or with a reason against it, none runs', () => {
  const at = { ...docker, sandbox: 'desk' as const }
  const call = CALLS.desktop
  for (const mode of MODES) {
    expect(decide(call, at, facts({ mode, desktop: { unavailable: null } }))).toEqual({ do: 'run', by: 'table' }) // prettier-ignore
    expect(decide(call, at, facts({ mode, desktop: { unavailable: 'It’s off.' } }))).toEqual({ do: 'error', text: 'It’s off.' }) // prettier-ignore
    expect(decide(call, at, facts({ mode })).do).toBe('error')
  }
})

test('a Never rule is a glob over the command and each of its parts', () => {
  const blocked = (rule: string, command: string, parts: string[] = []) =>
    decide(shell(command), docker, facts({ never: [rule], command: { kind: 'clear', parts } }))
      .do === 'block'
  for (const [rule, command] of [
    ['git push*', 'git push origin main'],
    ['GIT PUSH*', 'git  \tpush\norigin'],
    ['  git   push* ', 'git push'],
    ['*git* push* --force*', 'cd a && git -C b push origin --force'],
    ['rm ?', 'rm 😀'],
    ['*', 'ls'],
    ['a[b]c', 'a[b]c'],
    ['rm -[rf]*', 'rm -r a'],
    ['a**b?', 'a\nbc'],
  ] as const)
    expect([rule, command, blocked(rule, command)]).toEqual([rule, command, true])
  for (const [rule, command] of [
    ['git push', 'git push origin'],
    ['git push*', 'echo git push'],
    ['rm ?', 'rm ab'],
    ['a.c', 'abc'],
    ['', 'ls'],
  ] as const)
    expect([rule, command, blocked(rule, command)]).toEqual([rule, command, false])
  expect(blocked('git push*', 'true && git push', ['true', 'git push'])).toBe(true)
  // It blocks also when the check of the command failed: the first row comes first.
  expect(decide(shell('rm a'), docker, facts({ never: ['rm *'], command: null })).do).toBe('block')
})

test('a Never rule that cannot be checked refuses, in every mode and with every grant', () => {
  const command: CommandCheck = { kind: 'match', keys: [UNREADABLE], parts: [], partial: true }
  const call = shell('x')
  for (const place of PLACES)
    for (const mode of MODES) {
      const grants = new Set([grantKey(call, place, command.keys)])
      const refused = decide(call, place, facts({ mode, command, grants, never: ['npm *'] }))
      expect(refused).toEqual({
        do: 'error',
        text: "Score couldn't check this call, so it didn't run it.",
      })
      // Without a rule there is nothing to miss.
      expect(decide(call, place, facts({ mode, command, grants })).do).toBe('run')
    }
})

test('a yes to one unreadable or always-asked command is no yes to another', () => {
  for (const key of [UNREADABLE, ...ALWAYS_ASK]) {
    const command: CommandCheck = { kind: 'match', keys: [PLAIN, key], parts: [] }
    const first = decide(shell("python3 -c 'print(1)'"), docker, facts({ command }))
    const grants = new Set([first.do === 'ask' ? first.grantKey : ''])
    const again = (text: string) => decide(shell(text), docker, facts({ command, grants })).do
    expect([key, again("python3 -c 'print(1)'"), again("python3 -c 'print(2)'")]).toEqual([
      key,
      'run',
      'ask',
    ])
  }
})

test('a rule made to be slow still ends', () => {
  const never = [`${'*a'.repeat(100)}*b`]
  expect(decide(shell('a'.repeat(32_768)), docker, facts({ never })).do).toBe('run')
})

test('a call whose warnings do not fit on the card is an error', () => {
  const keys = Array.from({ length: 80 }, (_, i) => `a warning with a long name, number ${i}`)
  const command: CommandCheck = { kind: 'match', keys, parts: [] }
  expect(decide(shell('x'), docker, facts({ command }))).toEqual({
    do: 'error',
    text: NOT_SHOWN_TEXT.too_long,
  })
})

test('an address without a host is an error, with approvals off too', () => {
  for (const mode of MODES)
    expect(decide({ tool: 'web_fetch', url: 'file:///a' }, docker, facts({ mode })).do).toBe(
      'error',
    )
})

test('the force-push names that always ask are the ones the rules hold', () => {
  expect(ALWAYS_ASK.slice(0, 2).every(isKnownPatternKey)).toBe(true)
  // Score's own (RT.R3-3).
  expect(ALWAYS_ASK.slice(2)).toEqual(['delete a repository'])
})

test('the rules import only each other, zod and the hash, and name no clock, process or network', () => {
  for (const file of [
    ...[
      'check-call',
      'browser-call',
      'digest',
      'card',
      'plain',
      'gate-rules',
      'grant-scope',
      'host-key',
    ],
  ]) {
    const source = readFileSync(
      new URL(`../../src/runtimes/score/tools/${file}.ts`, import.meta.url),
      'utf8',
    )
    const code = source.replace(/^\s*(?:\/\/|\/?\*).*$/gm, '')
    const from = [...code.matchAll(/^import (type )?[^']*?from '([^']+)'/gm)]
    expect(from.length).toBe(code.match(/\bimport\b/g)?.length ?? 0)
    for (const [, typeOnly, name] of from)
      expect(typeOnly || /^(?:zod|node:crypto|\.\/[a-z-]+\.ts)$/.test(name!), name).toBeTruthy()
    expect(code).not.toMatch(
      /\b(?:Date|performance|process|globalThis|fetch|setTimeout|setInterval|console|random|require)\b/,
    )
  }
})
