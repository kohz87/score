import type { ChatWork, RunningItem, WorkAgent, WorkStep } from '@score/contract'

// Made-up work for the tests of this folder.
export const START = Date.UTC(2026, 9, 24, 9)
export const min = (n: number) => new Date(START + n * 60_000).toISOString()

/** "x Look": done; "> Write": doing; anything else: to do. */
export const steps = (...lines: string[]): WorkStep[] =>
  lines.map((line, n) => {
    const state = line.startsWith('x ') ? 'done' : line.startsWith('> ') ? 'doing' : 'to_do'
    return {
      ...{ id: String(n), text: line.replace(/^[x>] /, ''), state },
      startedAt: state === 'to_do' ? null : min(n),
      doneAt: state === 'done' ? min(n + 1) : null,
    }
  })
export function agentOf(
  agentId: string,
  list: WorkStep[],
  over: Partial<WorkAgent> = {},
): WorkAgent {
  return {
    ...{ agentId, runId: 'run', roomId: 'room-1', messageId: 'm1', state: 'works' },
    ...{ forAgent: null, waitsFor: null, now: null, startedAt: min(0), endedAt: null, ask: null },
    ...{ done: list.filter(({ state }) => state === 'done').length, total: list.length },
    ...{ steps: list, stepsLeft: 0, changedAt: null, listIsOver: false },
    ...over,
  }
}
export const itemOf = (id: string, over: Partial<RunningItem> = {}): RunningItem => ({
  ...{ runId: 'run', id, agentId: 'builder', kind: 'command', name: `pnpm ${id}` },
  ...{ state: 'running', exitCode: null, startedAt: min(Number(id) || 0), endedAt: null },
  ...{ canStop: true, only: false },
  ...over,
})
export function workOf(
  agents: WorkAgent[],
  items: RunningItem[] = [],
  over: Partial<ChatWork> = {},
): ChatWork {
  const total = agents.reduce((sum, agent) => sum + agent.total, 0)
  return {
    ...{ at: min(101), show: total > 0 || items.length > 0, goal: null, total },
    done: agents.reduce((sum, agent) => sum + agent.done, 0),
    ...{ agents, pauses: [], earlier: [], running: { items, itemsLeft: 0, over: [] } },
    ...over,
  }
}
