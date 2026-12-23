import type { CodeCommand } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { checkLine } from '../../src/code/line-check.ts'
import type { Mode } from '../score/docker-made-up.ts'
import { folderOfBox, lineOf, serve, world, type Server } from './command-helpers.ts'
import { AGENT, place, PROJECT, TWIN } from './helpers.ts'

// U4-3a and U4-3b in any order of lines, answers, stops, deaths of the server and faults of Docker.

const LINES = [
  ...['ls', 'pnpm test', 'rm -rf build', "eval 'open", 'git reset --hard', 'rm -r dist'],
  ...['git push', 'rm -rf /'],
]
const act = fc.oneof(
  {
    weight: 7,
    arbitrary: fc.record({
      do: fc.constant('line' as const),
      line: fc.constantFrom(...LINES),
      ref: fc.constantFrom(AGENT, TWIN, PROJECT),
    }),
  },
  {
    weight: 9,
    arbitrary: fc.record({
      do: fc.constant('answer' as const),
      which: fc.nat(1),
      choice: fc.constantFrom<('allow' | 'refuse')[]>('allow', 'allow', 'refuse'),
      right: fc.constantFrom(true, true, true, false),
      twice: fc.boolean(),
    }),
  },
  { weight: 1, arbitrary: fc.record({ do: fc.constant('stop' as const), which: fc.nat(3) }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant('restart' as const) }) },
  {
    weight: 1,
    arbitrary: fc.record({
      do: fc.constant('docker' as const),
      mode: fc.constantFrom<Mode>('ok', 'ok', 'error', 'lost', 'silent'),
    }),
  },
  {
    weight: 4,
    arbitrary: fc.record({
      do: fc.constant('wait' as const),
      ms: fc.constantFrom(1, 3, 20, 400, 130_000, 601_000),
    }),
  },
)
const death = fc.record({ write: fc.integer({ min: 3, max: 16 }), stored: fc.boolean() })

test('nothing risky starts without its own answer, nothing starts twice, one at a time, and every row ends', async () => {
  const seen = { asked: 0, unasked: 0, refused: 0, deaths: 0, lost: 0, expired: 0 }
  const at = place()
  const { sqlite } = at.db
  // Between two runs of this test only: an open ask can't be deleted.
  sqlite.exec('DROP TRIGGER code_asks_kept')
  await fc.assert(
    fc.asyncProperty(
      fc.array(act, { minLength: 4, maxLength: 26 }),
      fc.array(death, { maxLength: 2 }),
      fc.constantFrom(5, 700, Infinity),
      fc.constantFrom(1, 4, 25),
      async (acts, given, ms, turns) => {
        for (const table of ['score_sandboxes', 'code_commands', 'code_asks'])
          sqlite.exec(`DELETE FROM ${table}`)
        const all = world(at)
        const { clock, docker } = all
        const deaths = [...given]
        docker.program = () => ({ ms, code: 0, output: [['out', Buffer.from('said\n')]] })

        const allowed = new Set<string>()
        const starts = new Set<string>()
        const wrong: string[] = []
        const rowOf = sqlite.prepare(
          `SELECT c.id, c.command, c.ask_id FROM code_commands c
           JOIN score_sandboxes s ON s.code_command_id = c.id WHERE s.container_id = ?`,
        )
        docker.onStart = (container) => {
          const { args } = docker.containers.get(container)!
          const line = lineOf(args)
          const row = rowOf.get(container) as { id: string; command: string; ask_id: string }
          if (row.command !== line) wrong.push(`another line: ${line}`)
          if (starts.has(row.id)) wrong.push(`twice: ${line}`)
          starts.add(row.id)
          const verdict = checkLine(line).do
          if (verdict === 'refuse') wrong.push(`never: ${line}`)
          if (verdict === 'ask' && !allowed.has(row.ask_id)) wrong.push(`unasked: ${line}`)
          seen[verdict === 'ask' ? 'asked' : 'unasked'] += 1
          if (!args.join(' ').includes('--network none')) wrong.push('with network')
          for (const other of docker.containers.values())
            if (
              other.state === 'running' &&
              other.id !== container &&
              folderOfBox(other.args) === folderOfBox(args)
            )
              wrong.push(`beside another: ${line}`)
        }

        const begin = (): Server => {
          const diesAt = deaths.shift()
          seen.deaths += Number(diesAt !== undefined)
          return serve(all, diesAt ? { diesAt } : {})
        }
        let server = begin()
        const made: CodeCommand[] = []
        const asks = sqlite.prepare('SELECT id, digest FROM code_asks ORDER BY created_at, id')
        // A refusal is as good an answer as any; a dead server gives none.
        const quiet = (work: Promise<unknown>) => void work.catch(() => undefined)
        for (const one of acts) {
          if (one.do === 'line')
            quiet(server.commands.runLine(one.ref, one.line).then((row) => made.push(row)))
          if (one.do === 'answer') {
            const ask = asks.all().at(-1 - one.which) as { id: string; digest: string } | undefined
            if (ask) {
              if (one.choice === 'allow' && one.right) allowed.add(ask.id)
              const digest = one.right ? ask.digest : 'e'.repeat(64)
              for (let n = 0; n <= Number(one.twice); n += 1)
                quiet(server.asks.answer(ask.id, one.choice, digest))
            }
          }
          if (one.do === 'stop') {
            const command = made.at(-1 - one.which)
            if (command) quiet(server.commands.stop(command.folder, command.id))
          }
          if (one.do === 'docker') docker.mode = (verb) => (verb === 'ps' ? 'ok' : one.mode)
          if (one.do === 'restart') {
            server.die()
            server = begin()
          }
          // Few turns: the next one comes in the middle of this one's work.
          for (let n = 0; n < turns; n += 1) await clock.pass(1)
          if (one.do === 'wait') await clock.pass(one.ms)
        }

        // The last server lives on: what is there ends by itself, and an open ask closes.
        docker.mode = () => 'ok'
        deaths.length = 0
        server.die()
        server = begin()
        await clock.pass(800_000)
        const rows = sqlite.prepare('SELECT state FROM code_commands').all()
        for (const { state } of rows) expect(['ended', 'refused', 'lost']).toContain(state)
        const states = sqlite.prepare('SELECT state FROM code_asks').all()
        for (const { state } of states) expect(['refused', 'expired', 'used']).toContain(state)
        expect(wrong).toEqual([])
        expect(docker.containers.size).toBe(0)
        seen.lost += rows.filter(({ state }) => state === 'lost').length
        seen.refused += rows.filter(({ state }) => state === 'refused').length
        seen.expired += states.filter(({ state }) => state === 'expired').length
        server.die()
      },
    ),
    { numRuns: 200 },
  )
  expect(Math.min(...Object.values(seen)), JSON.stringify(seen)).toBeGreaterThan(20)
}, 120_000)
