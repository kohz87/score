import { AgentSummarySchema, type AgentSummary } from '@score/contract'
import fc from 'fast-check'
import { afterEach, expect, test, vi } from 'vitest'
import {
  addBlockReasons,
  availableStyle,
  colourChoices,
  firstModel,
  freeStyle,
  keepLastModel,
  lastModel,
  saveRunsOn,
} from './bold-add-agent.ts'
import { canAnswer } from './providers/providers-model.ts'
import { provider } from './providers/providers-test-utils.tsx'

const addAgentPalette = ['#6b8cff', '#2bb3c0', '#ff8a3d', '#8bd450'] as const

function agent(id: string, color: string, removed = false): AgentSummary {
  return AgentSummarySchema.parse({
    id,
    name: id,
    role: '',
    style: { color, shape: 'hexagon' },
    status: 'idle',
    activity: null,
    model: null,
    served: true,
    ...(removed
      ? {
          lifecycle: {
            state: 'removed',
            incarnationId: '11111111-1111-4111-8111-111111111111',
            operationId: null,
          },
        }
      : {}),
  })
}

afterEach(() => vi.unstubAllGlobals())

test('a full palette offers unused generated colours and never picks a taken one', () => {
  const agents = addAgentPalette.map((colour, index) => agent(`agent-${index}`, colour))
  const choices = colourChoices(agents)

  expect(choices.slice(0, 4).every((choice) => choice.takenBy !== null)).toBe(true)
  const free = choices.filter((choice) => choice.takenBy === null)
  expect(free.length).toBeGreaterThan(0)
  expect(new Set(choices.map((choice) => choice.colour)).size).toBe(choices.length)

  const style = availableStyle(agents)
  expect(agents.some((item) => item.style.color.toLowerCase() === style.color)).toBe(false)
  expect(choices.find((choice) => choice.colour === style.color)?.takenBy).toBeNull()
})

test('removed agents do not keep a colour', () => {
  const choices = colourChoices([agent('gone', addAgentPalette[0], true)])
  expect(choices[0]?.takenBy).toBeNull()
})

test('saveRunsOn returns the answer so the joined screen can state what separated', async () => {
  const answer = {
    backend: 'docker',
    raw: 'docker',
    separated: 'partly',
    docker: {
      image: null,
      network: true,
      mountsWorkspace: false,
      runsAsRoot: true,
      extraMounts: 0,
    },
    ssh: null,
    separatedTools: ['Terminal commands'],
    hostTools: ['MCP servers'],
    notes: ['Commands run as root inside the container.'],
    checked: { how: 'live', hermes: '0.21.5', at: '2026-10-24' },
  }
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json(answer)),
  )

  await expect(saveRunsOn('builder', { backend: 'docker' })).resolves.toEqual(answer)
})

const local = { backend: 'local', sshHost: '', sshUser: '' }
test('keeps the server blockers and explains the bridge URL one', () => {
  const reasons = addBlockReasons(
    ['A pinned bridge installation URL has not been configured.'],
    {},
    false,
    local,
  )
  expect(reasons).toHaveLength(1)
  expect(reasons[0]).toContain('SCORE_BRIDGE_INSTALL_URL')
  expect(reasons[0]).toContain('SCORE_BRIDGE_INSTALL_REF')
})
test('names an unconfirmed clone and a missing SSH host and user', () => {
  expect(addBlockReasons([], { cloneFrom: 'builder' }, false, local)).toEqual([
    'Tick “I’ve checked what this agent inherits.”',
  ])
  expect(
    addBlockReasons([], {}, false, { backend: 'ssh', sshHost: ' ', sshUser: '' }),
  ).toHaveLength(2)
  expect(addBlockReasons([], { cloneFrom: 'builder' }, true, local)).toEqual([])
})

test('reusing a removed agent’s name needs its own tick (2.0.8)', () => {
  const local = { backend: 'local', sshHost: '', sshUser: '' }
  expect(
    addBlockReasons([], {}, false, local, { id: 'g3', needed: true, confirmed: false }),
  ).toEqual(['Tick “Use the name g3 again.”'])
  expect(
    addBlockReasons([], {}, false, local, { id: 'g3', needed: true, confirmed: true }),
  ).toEqual([])
})

test('for any team and any choice, the new agent’s colour is never one somebody has', () => {
  const colour = fc.oneof(
    fc.constantFrom(...addAgentPalette),
    fc.integer({ min: 0, max: 0xffffff }).map((n) => `#${n.toString(16).padStart(6, '0')}`),
  )
  const style = fc.record({ color: colour, shape: fc.constantFrom('ball', 'hexagon') })
  fc.assert(
    fc.property(fc.array(colour, { maxLength: 12 }), fc.option(style), (colours, picked) => {
      const team = colours.map((one, index) => agent(`a${index}`, one))
      const free = freeStyle(team, picked as Parameters<typeof freeStyle>[1])
      expect(colours).not.toContain(free.color)
      if (picked) expect(free.shape).toBe(picked.shape)
      if (picked && !colours.includes(picked.color)) expect(free).toEqual(picked)
    }),
  )
})

test('for any endpoints, the first model is the last one used, else at an endpoint that can answer', () => {
  const ids = ['a', 'b', 'c'] as const
  const one = fc.record({ id: fc.constantFrom(...ids), local: fc.boolean() })
  const last = fc.record({ providerId: fc.constantFrom(...ids), model: fc.constantFrom('m', 'n') })
  fc.assert(
    fc.property(
      fc.uniqueArray(one, { selector: ({ id }) => id }),
      fc.option(last),
      (some, used) => {
        const providers = some.map((over) => provider(over))
        const first = firstModel(providers, used)
        if (used && some.some(({ id }) => id === used.providerId)) {
          expect(first).toBe(used)
          return
        }
        expect(first.model).toBe('')
        const at = providers.find(({ id }) => id === first.providerId)
        expect(at !== undefined).toBe(providers.length > 0)
        expect(at ? canAnswer(at) : false).toBe(providers.some(canAnswer))
      },
    ),
  )
})

test('the last model is read back, and nothing else that stands there', () => {
  keepLastModel({ providerId: 'demo', model: 'small' })
  expect(lastModel()).toEqual({ providerId: 'demo', model: 'small' })
  for (const junk of ['', '{', '7', '{"providerId":7}', 'null']) {
    window.localStorage.setItem('score.add-agent.model', junk)
    expect(lastModel()).toBeNull()
  }
  window.localStorage.clear()
})
