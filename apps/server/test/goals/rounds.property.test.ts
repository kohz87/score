import fc from 'fast-check'
import { afterEach, expect, test, vi } from 'vitest'
import { turnsDone } from '../../src/domain/goals/work/store.ts'
import { goalRow } from '../../src/domain/goals/store.ts'
import { ask, block, said, seen, world, type World } from './work-helpers.ts'

// Decision 257: a round has two turns for each agent on the card. What is open then goes into the next one: no work is lost, and
// nobody is cut off in a turn.

vi.setConfig({ testTimeout: 120_000 })

let w: World
afterEach(async () => {
  expect(w.errors).toEqual([])
  await w.close()
})
const inputs = () => w.begun.map(({ input }) => input)

test('after two turns of each the round ends, and the next one begins with what came back', async () => {
  w = await world({ end: { kind: 'rounds', rounds: 3 } })
  await w.end({ changes: true, reply: ask('birch', 'First look') })
  await w.end({ reply: said('The title is too long.') })
  await w.end({ changes: true, reply: ask('birch', 'Second look') })
  expect(seen(w).view.round).toBe(1)
  await w.end({ reply: `The menu is hidden.${said('Looked.')}` })
  expect(seen(w).view).toMatchObject({ state: 'running', round: 2 })
  expect(w.now()).toMatchObject({ agent: 'atlas' })
  expect(w.now()!.input).toContain('Still open from the last round')
  expect(w.now()!.input).toContain('> The menu is hidden.')
  // Who changed something still can't tick it, and the round has its line.
  expect(w.notes()).toEqual([1])
  await w.end({ reply: said('Nothing left.', { nothing_left: true }) })
  expect(seen(w).view.ended?.outcome).toBe('met')
})

test('a part that nobody has begun with, a question and the person’s words are not lost either', async () => {
  w = await world({ end: { kind: 'me' } })
  await w.end({ reply: said('', { ask: 'May I?' }) })
  await w.goOn()
  await w.say('Yes, but slowly')
  await w.end({ reply: block('action', ['Look here', 'Look there'].map((question) => ({ action: 'ask', to: 'birch', question }))) }) // prettier-ignore
  await w.end({ reply: `Here it is fine.${said('Looked.')}` })
  await w.say('And hurry')
  await w.end({ reply: said('', { ask: 'Whose place is there?' }) })
  // The round is full; its question still waits for the person.
  expect(seen(w).view).toMatchObject({ state: 'paused', round: 1, paused: { reason: 'asks' } })
  await w.goOn()
  expect(seen(w).view.round).toBe(2)
  for (const words of ['Look there', 'Whose place is there?', 'Here it is fine.'])
    expect(w.now()!.input).toContain(words)
  expect(inputs().join('\n')).toContain('Yes, but slowly')
  expect(inputs().join('\n')).toContain('And hurry')
})

test('the last round gives no part whose answer nobody could read any more', async () => {
  w = await world({ end: { kind: 'rounds', rounds: 1 } })
  await w.end({ reply: ask('birch') })
  await w.end({ reply: said('Looked.') })
  await w.end({ reply: ask('birch', 'Once more') })
  expect(w.now()).toMatchObject({ agent: 'atlas' })
  expect(w.now()!.input).toContain('its last turns are for finishing')
  await w.end({ reply: said('All of it.') })
  expect([w.begun.length, seen(w).view.state, seen(w).work.answer?.text]).toEqual([
    4,
    'ended',
    'Done.',
  ])
})

const WISHES = ['birch', 'cedar', 'both', 'done', 'fails', 'words', 'asks', 'go on'] as const
test('whatever they do: no round has more turns than the card says, and each word comes to somebody', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.array(fc.constantFrom(...WISHES), { minLength: 4, maxLength: 24 }),
      fc.boolean(),
      async (steps, three) => {
        w = await world({ added: three ? ['birch', 'cedar'] : ['birch'], end: { kind: 'me' } })
        const most = three ? 6 : 4
        const words: string[] = []
        const say = (what: string) => (words.push(`${what}-${words.length}-`), words.at(-1)!)
        for (const step of steps) {
          const running = seen(w).view.state === 'running'
          if (step === 'go on') await (running ? undefined : w.goOn())
          else if (step === 'words') await w.say(say('person'))
          else if (!running) continue
          else if (step === 'fails')
            await w.end({ status: 'failed', error: 'Stopped after 30 minutes', reply: '' }) // prettier-ignore
          else if (step === 'asks')
            await w.end({ changes: true, reply: said('', { ask: say('question') }) }) // prettier-ignore
          else if (step === 'done') {
            // What the agent who starts says at the end is the round's own answer; that of the others goes back to it.
            const own = w.now()!.agent === 'atlas'
            await w.end({
              changes: true,
              reply: `${own ? 'All' : say('result')}${said('Did it.')}`,
            })
          } else {
            const to = (step === 'both' ? ['birch', 'cedar'] : [step]).filter(
              (one) => one !== w.now()!.agent && (three || one !== 'cedar'),
            )
            const asks = to.map((one) => ({ action: 'ask', to: one, question: say('part') }))
            await w.end({ changes: true, reply: `Here.${asks.length ? block('action', asks) : said('Did it.')}` }) // prettier-ignore
          }
          expect(turnsDone(w.sqlite, goalRow(w.sqlite, w.id))).toBeLessThanOrEqual(most)
        }
        // Nobody is stopped for it.
        const cut = w.sqlite.prepare("SELECT count(*) AS n FROM runs WHERE status = 'cancelled'")
        expect(cut.get()!['n']).toBe(0)
        // To the end of what is open: then everything has been told.
        for (let n = 0; n < 40 && words.some((one) => !inputs().join('\n').includes(one)); n += 1)
          await (seen(w).view.state === 'running' ? w.end({ changes: true }) : w.goOn())
        for (const one of words) expect(inputs().join('\n')).toContain(one)
        await w.close()
      },
    ),
    { numRuns: 120 },
  )
})
