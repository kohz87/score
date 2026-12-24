import type { AgentSummary, TaskSummary } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { reaches, reachFrom, workByReply } from './home-model.ts'

// RT.U5-1: who gets the words from Home, for any text, any choice of "To" and any agents.
const ids = ['lead', 'builder', 'reviewer', 'designer', 'codex']
const states = [undefined, 'ready', 'needs_attention', 'removed'] as const
const agentsArb = fc.tuple(...ids.map(() => fc.constantFrom(...states))).map((all) =>
  ids.map(
    (id, index) =>
      ({
        id,
        name: `${id[0]!.toUpperCase()}${id.slice(1)}`,
        ...(all[index] ? { lifecycle: { state: all[index] } } : {}),
      }) as unknown as AgentSummary,
  ),
)
const words = fc.oneof(
  fc.string(),
  fc.constantFrom('hello', 'ask @builder about it', '/effort high', 'two\nlines', ' '),
)
const able = (agent: AgentSummary) => !agent.lifecycle || agent.lifecycle.state === 'ready'

test('a name in front decides; without one "To" does, and without that it is the main agent', () => {
  fc.assert(
    fc.property(
      agentsArb,
      fc.option(fc.constantFrom(...ids)),
      fc.option(fc.constantFrom(...ids, 'nobody', 'Builder', 'REVIEWER')),
      words,
      (agents, to, name, rest) => {
        const text = name === null ? rest : `@${name} ${rest}`
        const { agent, text: said } = reaches(text, to, 'lead', agents)
        // `rest` can begin with a name of its own; the examples that do are the other branch's.
        const named = agents.find(({ id }) => id === name?.toLowerCase())
        if (named && able(named)) {
          expect(agent?.id).toBe(named.id)
          // To another agent the name is only the address; to the main agent nothing is changed.
          expect(said).toBe(named.id === 'lead' ? text : rest.trimStart())
        } else if (!/^\s*@/.test(text)) {
          expect(agent?.id).toBe(to ?? 'lead')
          expect(said).toBe(text)
        } else if (name !== null) {
          // Nobody of that name can be spoken to: the words go on as they are.
          expect(agent?.id).toBe(to ?? 'lead')
          expect(said).toBe(text)
        }
      },
    ),
    { numRuns: 500 },
  )
})

test('words for the main agent never leave this chat, and words for another never stay in it', () => {
  fc.assert(
    fc.property(agentsArb, fc.option(fc.constantFrom(...ids)), words, (agents, to, text) => {
      const { agent } = reaches(text, to, 'lead', agents)
      const { elsewhere } = reachFrom(to, 'lead', agents, (id) => `d-${id}`)(text)
      if (agent!.id === 'lead') expect(elsewhere).toBeNull()
      else expect(elsewhere).toEqual({ roomId: `d-${agent!.id}`, name: agent!.name })
    }),
  )
})

test('every piece of work that is still there stands once, under the reply that gave it', () => {
  const passedArb = fc.uniqueArray(
    fc.record({ taskId: fc.nat(12).map(String), messageId: fc.constantFrom('a', 'b', 'c') }),
    { selector: ({ taskId }) => taskId },
  )
  fc.assert(
    fc.property(passedArb, fc.uniqueArray(fc.nat(12).map(String)), (passed, there) => {
      // One of three is archived: it is gone from here as from the Tasks page.
      const isShown = (id: string) => there.includes(id) && Number(id) % 3 !== 0
      const tasks = there.map(
        (id) => ({ id, hermesStatus: isShown(id) ? 'running' : 'archived' }) as TaskSummary,
      )
      const under = workByReply(passed, tasks)
      const shown = [...under].flatMap(([messageId, list]) =>
        list.map(({ id }) => ({ taskId: id, messageId })),
      )
      const order = (a: { taskId: string }, b: { taskId: string }) =>
        a.taskId.localeCompare(b.taskId)
      expect(shown.sort(order)).toEqual(passed.filter(({ taskId }) => isShown(taskId)).sort(order))
    }),
  )
})
