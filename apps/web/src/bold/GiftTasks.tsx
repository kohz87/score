import type { AgentSummary, TaskSummary } from '@score/contract'
import { useEffect, useState } from 'react'
import { CleanChat } from './CleanChat.tsx'
import { NeedFolders } from './OutsideFolders.tsx'
import { PressedLine, TaskTicks, type Pressed } from './TaskTicks.tsx'
import './task-need.css'

// One card for all that one turn gave out and that waits for the person's Start (RT.U5-6): why once, each task with its whole text
// and a tick, and one press.

/** The tasks in their order, those of one gift together where the first of them stands. */
export function byGift(tasks: readonly TaskSummary[]): TaskSummary[][] {
  const groups = new Map<string, TaskSummary[]>()
  for (const task of tasks) {
    const key = task.need?.kind === 'start' && task.gift ? `gift:${task.gift}` : `task:${task.id}`
    const group = groups.get(key)
    if (group) group.push(task)
    else groups.set(key, [task])
  }
  return [...groups.values()]
}
export const giftKey = ([first]: readonly TaskSummary[]): string =>
  first?.need?.kind === 'start' && first.gift ? first.gift : first!.id
/** “Start several” is for what stands on more than one card. */
export const inSeveralGifts = (tasks: readonly TaskSummary[]): boolean =>
  byGift(tasks.filter(({ need }) => need?.kind === 'start')).length > 1

export const giftTitle = (count: number) => `${count} tasks wait for your Start`

/** A turn may still be giving out: one that comes while the person is about to press isn't started by that press. */
const STILL_MS = 700
function useStill(count: number): boolean {
  const [seen, setSeen] = useState(count)
  useEffect(() => {
    const timer = setTimeout(() => setSeen(count), STILL_MS)
    return () => clearTimeout(timer)
  }, [count])
  return count <= seen
}

export function GiftTasks({
  tasks,
  agents,
  onHome = false,
}: {
  tasks: readonly TaskSummary[]
  agents: readonly AgentSummary[]
  onHome?: boolean
}) {
  const [said, setSaid] = useState<Pressed | null>(null)
  const still = useStill(tasks.length)
  const whys = [...new Set(tasks.map(({ need }) => need!.why))]
  const folders = [...new Set(tasks.flatMap(({ need }) => need!.folders ?? []))]
  const anew = tasks.flatMap(({ need }) => need!.newChatWith ?? [])[0]
  return (
    <div className="bold-several bold-gift" data-protected="flex">
      <p className="bold-gift-title">{giftTitle(tasks.length)}</p>
      {whys.map((why) => (
        <p key={why}>{why}</p>
      ))}
      <NeedFolders folders={folders.length ? folders : undefined} />
      <fieldset disabled={!still}>
        <TaskTicks
          {...{ tasks, agents, label: giftTitle(tasks.length), texts: true }}
          press={{ action: 'start', words: (count) => `Start ${count}` }}
          second={{ action: 'leave', words: (count) => `Leave ${count}` }}
          onPressed={setSaid}
          beside={(busy) => anew && <CleanChat agentId={anew} disabled={busy} onHome={onHome} />}
        />
      </fieldset>
      <PressedLine
        said={said}
        words={
          said?.action === 'leave' ? `${said.done} are back in To do.` : `Started ${said?.done}.`
        }
      />
    </div>
  )
}
