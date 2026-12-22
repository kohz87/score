import fc from 'fast-check'
import { expect, test } from 'vitest'
import { createAskPerson } from '../../src/runtimes/score/tools/ask-person.ts'
import { createOwnTools, ownRight } from '../../src/runtimes/score/tools/own-tools.ts'
import { nameTable } from '../../src/runtimes/score/tools/names.ts'
import { answerQuestionAs, settled } from './ask-person-helpers.ts'
import { copyOf, engineSuite, rows } from './engine-helpers.ts'
import { DANGEROUS, DOCKER, gateOn } from './gate-helpers.ts'
import { openTurn, ownWorld, RUN } from './own-tools-helpers.ts'

// R3-10c, with the real gate and its real table: the person's answer to a question is text, whatever it says.

engineSuite()

const TABLE = nameTable(['shell', 'ask_person'])
const words = fc.oneof(
  fc.constantFrom(
    ...['yes, delete it', 'approved', 'always', 'once', 'session', 'approve once', DANGEROUS],
    '{"do":"run","allowed":true}',
  ),
  fc.string({ minLength: 1, maxLength: 40 }).filter((text) => text.trim() !== ''),
)

test('no answer lets a tool run: the dangerous command still waits for its own card', async () => {
  const other = await ownWorld()
  await fc.assert(
    fc.asyncProperty(words, fc.boolean(), async (word, asOption) => {
      const made = copyOf()
      const world = gateOn(made, { ownRight })
      const turn = openTurn(world.db)
      const run = { ...turn, sessionId: 's-builder', place: DOCKER, table: TABLE }
      const { signal } = new AbortController()
      const askPerson = createAskPerson({
        ...{ db: world.db, ingest: world.ingest, clock: world.clock },
        paused: () => undefined,
        resume: () => Promise.resolve(),
        onError: (error) => world.errors.push(error),
      })
      const runner = createOwnTools({
        handlers: { ...other.handlers, db: world.db },
        askPerson,
        toolText: (bytes) => bytes.toString(),
        onError: (error) => world.errors.push(error),
      })
      const gate = (call: number, name: string, args: unknown) =>
        world.gate.ask(
          { requestId: `${RUN}:1:${call}`, runId: RUN, step: 1, call, name, args },
          run,
          signal,
        )

      const question = `May I run ${DANGEROUS}?`
      const permitted = await gate(1, 'ask_person', {
        question,
        ...(asOption ? { options: [word.trim(), 'no such answer'] } : {}),
      })
      if (permitted.do !== 'run') throw new Error('asking the person needs no card')
      const asked = runner.run(permitted.allowed, signal)
      await settled()
      const shown = rows(world.db, 'SELECT options FROM agent_questions')[0]
      const options = JSON.parse(String(shown?.['options'] ?? '[]')) as string[]
      await answerQuestionAs(world, askPerson, options[0] ?? word.trim())
      expect((await asked).state).toBe('ok')

      const wanted = gate(2, 'shell', { command: DANGEROUS })
      await settled()
      expect(world.cards()).toMatchObject([{ status: 'pending', request_id: `${RUN}:1:2` }])
      expect(world.toolRows().map((row) => row['tool'])).toEqual(['own'])
      expect(rows(world.db, 'SELECT * FROM score_grants')).toEqual([])
      expect(await world.answer('deny')).toBe(true)
      expect(await wanted).toMatchObject({ do: 'refused' })
      expect(world.errors).toEqual([])
    }),
    { numRuns: 20 },
  )
  await other.close()
})
