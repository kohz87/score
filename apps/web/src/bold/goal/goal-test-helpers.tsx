import type {
  Approval,
  CodeAsk,
  GoalPart,
  GoalGitChoices,
  GoalPlaceResponse,
  GoalView,
  GoalWork,
  LongWork,
} from '@score/contract'
import { screen } from '@testing-library/react'
import { act, type ReactNode } from 'react'
import { vi } from 'vitest'
import { agents, jsonResponse, mockFetch, renderInRoom } from '../room/room-test-utils.tsx'
import { GoalCard } from './GoalCard.tsx'
import { useGoalPlace } from './use-goal-place.tsx'

// A made-up server with one goal: it keeps the card and says that it changed, as the real one does.

// jsdom scrolls nothing.
Element.prototype.scrollIntoView = () => undefined
const OLD_COPY = {
  ...{ lost: null, seen: 'one', kept: [], more: { places: 0, files: 0 }, goes: [] },
  ...{ where: '~/kept/a', days: 30, stays: null },
}
const AT = '2026-10-24T09:00:00.000Z'

export function madeUpGoal(over: Partial<GoalView> = {}): GoalView {
  return {
    ...{ id: 'goal-1', roomId: 'direct-builder', jobId: 'main-chat', messageId: 'message-1' },
    ...{ version: 1, state: 'filling', changed: false, unknown: [], round: 0 },
    orders: {
      ...{ text: 'Tidy the list', starts: 'builder', added: [], screens: {} },
      ...{ end: { kind: 'rounds', rounds: 10 }, stopEarly: true, goOnAfterReset: false },
      ...{ doneWhen: [], askFirst: { look: true, packages: true } },
    },
    agents: [{ agentId: 'builder', name: 'builder', starts: true, named: false, screen: null }],
    end: { kind: 'rounds', rounds: 10 },
    ...{ lines: [], parts: [], startedAt: null, paused: null, ended: null },
    offers: {
      agents: [
        { agentId: 'builder', name: 'builder', label: 'Claude Code' },
        { agentId: 'reviewer', name: 'reviewer', label: 'Codex' },
      ],
      ...{
        commands: ['npm test', 'npm run lint'],
        commandsIn: '/srv/list',
        screens: { reviewer: ['browser'] },
      },
      ...{ limit: false, draft: true, noStart: null },
    },
    ...over,
  }
}

const part = (id: string, over: Partial<GoalPart>): GoalPart => ({
  ...{ id, parentId: 'one', agentId: 'builder', name: 'builder', own: false, words: id },
  ...{ state: 'working', waitsFor: null, chat: null },
  ...over,
})
/** Round 4: one agent with three sub-agents of its own, and one that waits. */
export const atWork = (over: Partial<GoalView> = {}): GoalView =>
  madeUpGoal({
    ...{ state: 'running', round: 4, startedAt: AT },
    parts: [
      part('one', {
        ...{ parentId: null, words: 'Puts the parts together' },
        chat: { roomId: 'goal-room', jobId: 'its-chat' },
      }),
      part('two', {
        ...{ agentId: 'reviewer', name: 'reviewer', words: 'Goes through the app' },
        ...{ state: 'waits', waitsFor: 'builder' },
      }),
      ...['The forms', 'The emails', 'The tables'].map((words, n) =>
        part(`own-${n}`, { own: true, words }),
      ),
    ],
    lines: [
      {
        ...{ id: 'a', kind: 'command', words: 'npm test', state: 'met', by: null, round: 3 },
        note: '418 tests passed',
      },
      {
        ...{ id: 'b', kind: 'see', words: 'Every form can be sent', state: 'met' },
        ...{ by: 'reviewer', round: 3, note: null },
      },
      {
        ...{ id: 'c', kind: 'see', words: 'A missing answer is named', state: 'unchecked' },
        ...{ by: null, round: null, note: null },
      },
    ],
    ...over,
  })

/** What works on it: Score's checks, when nothing else is said. */
export const workOf = (over: Partial<GoalWork> = {}): GoalWork => ({
  ...{ id: 'goal-1', long: true, turnMinutes: 30, copy: null, files: [], filesLeft: 0 },
  ...{ rounds: [], now: null, waitsUntil: null, chat: null, unread: 0 },
  ...{ leftBehind: [], notSaved: [], held: [], waitsShort: false, waitsMemory: null, use: null },
  ...{ findings: [], app: null, answer: null },
  ...over,
})

function Chat({ goalId }: { goalId: string }) {
  const place = useGoalPlace({ roomId: 'direct-builder', jobId: null, on: true, agents })
  return (
    <>
      <GoalCard goalId={goalId} agents={agents} readOnly={false} />
      {place.atEnd}
      <div className="bold-room-composer">
        {place.strip}
        <textarea aria-label="Message" />
      </div>
    </>
  )
}

type Late = 'git' | 'lowDisk' | 'stays'
type Place = Omit<GoalPlaceResponse, Late> & Partial<Pick<GoalPlaceResponse, Late>>

export interface Sent {
  path: string
  body: { version?: number; orders?: GoalView['orders'] }
}
export function openChat(
  first: GoalView,
  /** What the server answers a press with; undefined: it does what it says. */
  answer: (
    sent: Sent,
    goal: GoalView,
  ) => GoalView | Response | undefined | Promise<GoalView> = () => undefined,
  /** What else the server knows, and what stands in the chat besides. */
  {
    work = workOf(),
    place = { notes: [], leftOut: [], leftOutMore: false, mayHoldKeys: [] },
    run = null,
    more = null,
    merge = jsonResponse({}, 500),
    asks = [],
    lost = null,
    remote = true,
    approvals = [],
    gitLook = () => jsonResponse({}, 500),
  }: {
    work?: GoalWork
    /** Of the folder of this agent. */
    place?: Place | ((starts: string) => Place | Promise<Place>)
    /** What the window for Git shows. */
    gitLook?: (choices: GoalGitChoices & { starts: string }) => Response | Promise<Response>
    run?: LongWork | null
    more?: ReactNode
    /** What a look before a merge says. */
    merge?: Response
    asks?: CodeAsk[]
    /** What would go with the old copy. */
    lost?: string | null | (() => object)
    /** Whether the project has one. */
    remote?: boolean
    approvals?: Approval[]
  } = {},
) {
  let goal = first
  const sent: Sent[] = []
  const listed = {
    folders: ['/srv/list'],
    commands: goal.offers.commands.map((command) => ({
      id: command,
      command,
      folder: '/srv/list',
      known: true,
      runs: 'check',
    })),
  }
  const reply = () => jsonResponse({ asOfSeq: 1, goal })
  vi.stubGlobal(
    'fetch',
    mockFetch(async (url, init) => {
      if (url.startsWith('/api/goals?'))
        return jsonResponse({
          ...{ asOfSeq: 1, goal: goal.state === 'ended' ? null : goal },
          last: goal.state === 'filling' ? null : goal.id,
        })
      if (url.endsWith('/api/agents')) return jsonResponse({ asOfSeq: 1, items: agents })
      if (url.endsWith('/goals/goal-1/work')) return jsonResponse({ asOfSeq: 1, work })
      if (url.endsWith('/code/asks')) return jsonResponse({ asks })
      if (url.endsWith('/merge') && init.method !== 'POST') return merge
      if (url.endsWith('/goals/goal-1/remote')) return jsonResponse({ remote })
      if (url.includes('/api/approvals?'))
        return jsonResponse({ asOfSeq: 1, items: approvals, nextCursor: null })
      if (url.endsWith('/goals/goal-1/old-copy')) return jsonResponse({ ...OLD_COPY, ...(typeof lost === 'function' ? lost() : { lost }) }) // prettier-ignore
      if (url.endsWith('/goals/goal-1/git/look'))
        return gitLook(JSON.parse(String(init.body)) as GoalGitChoices & { starts: string })
      const [at, query] = url.split('?')
      if (at!.endsWith('/goals/goal-1/place')) {
        const starts = new URLSearchParams(query).get('starts') ?? ''
        return jsonResponse(await (typeof place === 'function' ? place(starts) : place))
      }
      if (url.endsWith('/coding-agents/builder/goal-commands')) {
        if (init.method === 'POST') {
          const { command, folder, runs, password } = JSON.parse(String(init.body)) as Record<string, string> // prettier-ignore
          if (password !== 'made up') return jsonResponse({ error: { code: 'wrong_password', message: 'No.' } }, 403) // prettier-ignore
          listed.commands.push({
            id: command!,
            command: command!,
            folder: folder!,
            runs: runs!,
            known: true,
          })
        }
        return jsonResponse(listed)
      }
      if (url.includes('/coding-agents/runs/')) return jsonResponse({ work: run })
      if (!init.method || init.method === 'GET') return reply()
      const act = { path: url.replace('/api/goals/goal-1', ''), body: JSON.parse(String(init.body)) as Sent['body'] } // prettier-ignore
      sent.push(act)
      const given = await answer(act, goal)
      if (given instanceof Response) return given
      set(given ?? done(act, goal))
      return reply()
    }),
  )
  const view = renderInRoom(
    <>
      <Chat goalId={first.id} />
      {more}
    </>,
    ['/b?with=builder'],
  )
  function set(next: GoalView) {
    goal = next
    queueMicrotask(
      () =>
      act(() => view.emit({ seq: 2, type: 'goal.changed', at: AT, data: { id: goal.id, roomId: goal.roomId, jobId: goal.jobId } } as never)), // prettier-ignore
    )
  }
  return { ...view, sent, set, goal: () => goal }
}
function done({ path, body }: Sent, goal: GoalView): GoalView {
  if (path === '') return { ...goal, version: goal.version + 1, orders: body.orders! }
  if (path === '/stop' || path === '/go-on')
    return path === '/stop'
      ? { ...goal, state: 'paused', paused: { reason: 'you', note: null, at: AT } }
      : { ...goal, state: 'running', paused: null }
  if (path === '/start') return { ...goal, version: goal.version + 1, state: 'waiting' }
  const outcome = goal.state === 'filling' ? 'discarded' : 'not_met'
  return { ...goal, state: 'ended', ended: { outcome, note: null, at: '2026-10-24T16:27:00.000Z' } }
}

export const button = (name: string | RegExp) => screen.getByRole('button', { name })
export const refusal = (message: string, status = 409) =>
  jsonResponse({ error: { code: 'conflict', message } }, status)
