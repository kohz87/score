import type { AgentSummary, TaskSummary } from '@score/contract'
import { useEffect, useRef } from 'react'
import { Link } from 'react-router'
import { AgentGlyph } from '../../components/AgentGlyph.tsx'
import { agentDisplayName } from '../bold-agents.ts'
import { boldTaskLink } from '../bold-links.ts'
import { taskChat } from '../bold-tasks-model.ts'
import { startsByPerson, workLook, type WorkLook } from './home-model.ts'
import { WaitingWork } from './WaitingWork.tsx'

export function Mark({ mark }: { mark: WorkLook['mark'] }) {
  return (
    <span className={`bold-home-mark is-${mark}`} aria-hidden="true">
      {mark === 'done' ? '✓' : null}
    </span>
  )
}

/** Work that the main agent gave to somebody: how it stands now, and the way to where it is done. */
export function WorkCard({
  task,
  held,
  byRule,
  agents,
  say,
}: {
  task: TaskSummary
  held: boolean
  byRule: boolean
  agents: AgentSummary[]
  say: (text: string) => void
}) {
  const waits = startsByPerson(task)
  const link = useRef<HTMLAnchorElement>(null)
  const started = useRef(false)
  // The button they pressed is gone: whoever uses the keyboard goes on from the card.
  useEffect(() => {
    if (!waits && started.current && document.activeElement === document.body) link.current?.focus()
    if (!waits) started.current = false
  }, [waits])
  if (waits)
    return (
      <WaitingWork
        {...{ task, held, byRule, agents, say }}
        onStarted={() => {
          started.current = true
        }}
      />
    )
  const { mark, word } = workLook(task)
  const agent = agents.find(({ id }) => id === task.assignee)
  const chat = taskChat(task, agents)
  const open = chat === null ? 'Open task' : task.roomId ? 'Open room' : 'Open chat'
  return (
    <Link
      ref={link}
      className="bold-home-work"
      to={chat ?? boldTaskLink(task.id)}
      data-task={task.id}
    >
      <Mark mark={mark} />
      {agent && <AgentGlyph agent={agent} size="xs" bare decorative />}
      <span className="bold-home-work-title" title={task.title}>
        {agent && <span className="bold-sr-only">{agentDisplayName(agent)}: </span>}
        {task.title}
      </span>
      {mark === 'stopped' ? (
        <span className="bold-chat-needs" data-protected="inline-flex">
          {word}
        </span>
      ) : (
        <span className="bold-home-quiet">{word}</span>
      )}
      <span className="bold-home-quiet">{open}</span>
    </Link>
  )
}
