import type { AgentSummary, PassedWork, TaskSummary } from '@score/contract'
import type { Reach } from '../../routes/chat/composer-types.ts'
import { agentDisplayName, canTalkTo } from '../bold-agents.ts'
import { blockedTask, taskStateLabel } from '../room/task-queries.ts'

/** The agent whose name stands in front of the words, by its id or its name; null when nobody of that name can be spoken to. */
export function namedFirst(text: string, agents: readonly AgentSummary[]): AgentSummary | null {
  const word = /^\s*@(\S+)(?:\s|$)/.exec(text)?.[1]?.toLowerCase()
  if (word === undefined) return null
  const able = agents.filter(canTalkTo)
  return (
    able.find(({ id }) => id.toLowerCase() === word) ??
    able.find((agent) => agentDisplayName(agent).toLowerCase() === word) ??
    null
  )
}

/** Who gets the words: the agent named in front of them, else whoever "To" says, else the main agent. */
export function reaches(
  text: string,
  to: string | null,
  mainId: string,
  agents: readonly AgentSummary[],
): { agent: AgentSummary | undefined; text: string } {
  const named = namedFirst(text, agents)
  const id = named?.id ?? to ?? mainId
  return {
    agent: agents.find((agent) => agent.id === id),
    // Its name was only the address. To the main agent's own chat the words go as they were written.
    text: named && named.id !== mainId ? text.replace(/^\s*@\S+\s*/, '') : text,
  }
}

/** The same for the message box: another agent's words go to its own Direct chat. */
export function reachFrom(
  to: string | null,
  mainId: string,
  agents: readonly AgentSummary[],
  directOf: (agentId: string) => string | null,
): (text: string) => Reach {
  return (written) => {
    const { agent, text } = reaches(written, to, mainId, agents)
    return {
      text,
      elsewhere:
        agent && agent.id !== mainId
          ? { roomId: directOf(agent.id), name: agentDisplayName(agent) }
          : null,
    }
  }
}

export type WorkLook = { mark: 'busy' | 'done' | 'stopped' | 'waiting'; word: string }

/**
 * It waits for the person to start it: they never did, or put it back. One that waits for another task says that itself. What the
 * main agent gave out has no other way to stand there, since else it starts by itself.
 */
export const startsByPerson = (task: TaskSummary): boolean =>
  task.hermesStatus === 'todo' &&
  (task.start ? !task.start.wanted : task.badge?.kind !== 'starts_after')

/** What a card says about the work it stands for, in the words of the Tasks page. */
export function workLook(task: TaskSummary): WorkLook {
  const word = taskStateLabel(task)
  if (blockedTask(task)) return { mark: 'stopped', word }
  if (task.column === 'done' || task.column === 'in_review') return { mark: 'done', word }
  if (task.column === 'planned') return { mark: 'waiting', word }
  return { mark: 'busy', word }
}

/** The work under each reply, in the order it was given. What was archived is put away here too, as on the Tasks page. */
export function workByReply(
  passed: readonly Pick<PassedWork, 'taskId' | 'messageId'>[],
  tasks: readonly TaskSummary[],
): Map<string, TaskSummary[]> {
  const byId = new Map(tasks.map((task) => [task.id, task]))
  const under = new Map<string, TaskSummary[]>()
  for (const { taskId, messageId } of passed) {
    const task = byId.get(taskId)
    if (task && task.hermesStatus !== 'archived')
      under.set(messageId, [...(under.get(messageId) ?? []), task])
  }
  return under
}
