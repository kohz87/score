import {
  DEFAULT_ACTION_RULES,
  type ActionKind,
  type ActionRule,
  type ActionRules,
} from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { chooseMain } from '../../src/domain/main-agent/main.ts'
import { setRule } from '../../src/domain/main-agent/rules.ts'
import { engineSuite } from './engine-helpers.ts'
import { DOCKER, gateOn, openRun, tick } from './gate-helpers.ts'

// RT.U5-1, step B: the rules in the real gate, in any order of changed rules, another main agent, answers, a change while a card
// waits, and restarts, with a network or without and before and after words from outside. The test keeps its own account of the
// rules and says itself what each command is.

engineSuite()

const COMMANDS: Readonly<Record<string, readonly (ActionKind | 'money')[]>> = {
  ls: ['read'],
  'touch a': ['draft'],
  'python a.py': ['read', 'draft'],
  'python b.py': ['read', 'draft'],
  'npm test': ['read', 'draft'],
  'curl -s https://x.example': ['read'],
  'mail -s hi a@x.example': ['send'],
  'git push': ['publish'],
  'rm ../a': ['delete'],
  // Its own folder in a sandbox. The second one has today's warning besides.
  'rm a': ['draft'],
  'rm -rf build': ['draft'],
  passwd: ['money'],
}
/** Programs of the project: with a network they ask after words from outside, and a yes for the job covers the program. */
const PROGRAMS: Readonly<Record<string, string>> = {
  ...{ 'python a.py': 'python', 'python b.py': 'python', 'npm test': 'npm test' },
}
const change = {
  kind: fc.constantFrom<ActionKind>('read', 'draft', 'send', 'publish', 'delete'),
  rule: fc.constantFrom<ActionRule>('do', 'ask', 'never'),
}
const op = fc.oneof(
  {
    weight: 14,
    arbitrary: fc.record({
      do: fc.constant('call' as const),
      command: fc.constantFrom(
        'ls',
        ...Object.keys(PROGRAMS),
        'python a.py',
        'curl -s https://x.example',
        ...Object.keys(COMMANDS),
      ),
      /** What the person changes while the card waits. */
      meanwhile: fc.option(fc.record(change), { freq: 3 }),
      answer: fc.constantFrom<('once' | 'session' | 'deny')[]>(
        'once',
        'session',
        'session',
        'deny',
      ),
    }),
  },
  { weight: 4, arbitrary: fc.record({ do: fc.constant('rule' as const), ...change }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant('main' as const), on: fc.boolean() }) },
  { weight: 1, arbitrary: fc.constant({ do: 'restart' as const }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant('mode' as const), off: fc.boolean() }) },
)
const met = { ran: 0, asked: 0, never: 0, session: 0, changed: 0, notMain: 0, code: 0, program: 0 }

test('what runs is allowed by the rules of that moment, or by a yes of the person to this very call', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.array(op, { minLength: 10, maxLength: 40 }),
      fc.boolean(),
      async (ops, network) => {
        // prettier-ignore
        let w = gateOn()
        const { db } = w
        const at = () => new Date(w.clock.now()).toISOString()
        const choose = (on: boolean) =>
          db.tx((sqlite) => void chooseMain(sqlite, on ? 'builder' : null, at()))
        db.sqlite.exec("INSERT OR IGNORE INTO agents_proj (id, detail) VALUES ('builder', '{}')")
        choose(true)
        db.sqlite.prepare("UPDATE agent_profiles SET network = ? WHERE id = 'builder'").run(network ? 1 : 0) // prettier-ignore
        const place = { ...DOCKER, network }
        let outside = false
        const run = openRun(db, 'r-1')
        const rules: ActionRules = { ...DEFAULT_ACTION_RULES }
        let isMain = true
        let off = false
        let step = 0
        /** The commands with a yes for the job that no change has ended. */
        const sessions = new Set<string>()
        const programs = new Set<string>()
        const set = (kind: ActionKind, rule: ActionRule) => {
          if (!isMain || rules[kind] === rule) return false
          const asked = { agentId: 'builder', kind, rule, verified: true }
          db.tx((sqlite) => void setRule(sqlite, asked, at()))
          sessions.clear()
          programs.clear()
          rules[kind] = rule
          return true
        }
        for (const one of ops) {
          if (one.do === 'rule') set(one.kind, one.rule)
          else if (one.do === 'main') choose((isMain = one.on))
          else if (one.do === 'restart') w = gateOn({ db, ingest: w.ingest }, { clock: w.clock })
          else if (one.do === 'mode') {
            w.setMode(one.off ? 'off' : 'manual')
            if (off !== one.off) {
              sessions.clear()
              programs.clear()
            }
            off = one.off
          } else {
            const kinds = COMMANDS[one.command]!
            const before = w.cards().length
            const asking = w.ask(
              run,
              'shell',
              { command: one.command },
              { step: (step += 1), place },
            )
            await tick()
            const card = w.cards()[before]
            const changed =
              card !== undefined &&
              one.meanwhile !== null &&
              set(one.meanwhile.kind, one.meanwhile.rule)
            const lasts = card !== undefined && String(card['choices']).includes('session')
            const choice = one.answer === 'session' && !lasts ? 'once' : one.answer
            if (card) {
              met.asked += 1
              await w.answer(choice)
            }
            const { do: how } = await asking
            const program = network && outside ? PROGRAMS[one.command] : undefined
            // What ran brought its words, whoever ran it.
            if (how === 'run' && network && one.command.startsWith('curl')) outside = true
            if (!isMain) {
              met.notMain += 1
              continue
            }
            const ruled = (rule: ActionRule) =>
              kinds.some((kind) => kind !== 'money' && rules[kind] === rule)
            if (how !== 'run') {
              if (kinds.includes('money') || ruled('never')) met.never += 1
              continue
            }
            met.ran += 1
            expect(kinds, 'only the person').not.toContain('money')
            expect(ruled('never'), one.command).toBe(false)
            if (card) expect(choice).not.toBe('deny')
            else if (ruled('ask')) expect(sessions, one.command).toContain(one.command)
            else if (program !== undefined) expect(programs, one.command).toContain(program)
            if (program !== undefined && !ruled('ask')) met[card ? 'code' : 'program'] += 1
            if (!card && ruled('ask')) met.session += 1
            // What reaches others or can't be taken back is asked about each time.
            if (ruled('ask') && !kinds.includes('read') && !kinds.includes('draft'))
              expect([card !== undefined, lasts && !changed]).toEqual([true, false])
            if (changed) met.changed += 1
            else if (card && choice === 'session') {
              if (program !== undefined && !ruled('ask')) programs.add(program)
              else sessions.add(one.command)
            }
          }
        }
        expect(w.errors).toEqual([])
      },
    ),
    { numRuns: 500 },
  )
  expect(Math.min(...Object.values(met)), JSON.stringify(met)).toBeGreaterThan(5)
}, 120_000)
