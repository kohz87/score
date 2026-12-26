import type { AgentSummary, TaskSummary } from '@score/contract'
import { useId, useState } from 'react'
import { Link } from 'react-router'
import { AgentGlyph } from '../../components/AgentGlyph.tsx'
import { useStreamQuery } from '../../data/query-client.ts'
import { roomsQuery } from '../../routes/chat/queries.ts'
import { agentDisplayName } from '../bold-agents.ts'
import { boldTaskLink } from '../bold-links.ts'
import { CleanChat } from '../CleanChat.tsx'
import { unseen } from '../code/code-words.ts'
import { OpeningText, useOpening } from '../OpeningText.tsx'
import { NeedFolders } from '../OutsideFolders.tsx'
import { startButtons, waitSentence } from '../task-start/start-words.ts'
import { useMinute } from '../task-start/use-minute.ts'
import { useStartWork } from './use-start-work.ts'
import './waiting-work.css'

/** Work that the main agent gave out and that only the person starts: whom it is for, all that they get, and Start. */
export function WaitingWork({
  task,
  held,
  byRule,
  agents,
  say,
  onStarted,
}: {
  task: TaskSummary
  /** It waited from the start; else the person put it back themselves. */
  held: boolean
  /** It waited because of the person's rule alone; else words from outside were in the chat. */
  byRule: boolean
  agents: AgentSummary[]
  say: (text: string) => void
  onStarted: () => void
}) {
  const ids = useId()
  const now = useMinute()
  // What the person hasn't read shows its whole text at once, also when they put it back.
  const [open, setOpen] = useState(task.need?.kind === 'start' || task.readFirst === true)
  // The version whose text the person last had before them.
  const [read, setRead] = useState<string | null>(null)
  const { start, busy, error } = useStartWork(task, say, () => setOpen(true))
  const detail = useOpening(task, open)
  const whole = open ? detail.data : undefined
  if (whole && whole.updatedAt !== read) setRead(whole.updatedAt)
  const rooms = useStreamQuery(roomsQuery).data?.rooms
  const agent = agents.find(({ id }) => id === task.assignee)
  const name = agent ? agentDisplayName(agent) : (task.assignee ?? 'Nobody')
  const room = task.roomId ? rooms?.find(({ id }) => id === task.roomId)?.name : undefined
  // The agent may have named a time or other tasks; it says yes to both.
  const then = task.start ? waitSentence(task.start, now) : null
  const title = unseen((whole ?? task).title)
  return (
    <section
      className="bold-home-ask"
      data-protected="block"
      data-task={task.id}
      aria-labelledby={`${ids}-title`}
    >
      <div className="bold-home-ask-head">
        {agent && <AgentGlyph agent={agent} size="xs" bare decorative />}
        <span className="bold-home-ask-who">
          For {name}
          {room && `, in ${unseen(room)}`}
        </span>
        <span className="bold-chat-needs" data-protected="inline-flex">
          Waits for you
        </span>
      </div>
      <p className="bold-home-ask-title" id={`${ids}-title`}>
        {title}
      </p>
      {held && (
        <p className="bold-home-quiet">
          {task.need
            ? task.need.why
            : byRule
              ? 'Your rules say to ask you before work is given out.'
              : 'This chat holds words from the web, mail or other people, so nothing starts by itself.'}
        </p>
      )}
      <NeedFolders folders={task.need?.folders} />
      {then && (
        <p className="bold-home-quiet">
          After you press Start it begins by itself: {then.charAt(0).toLowerCase() + then.slice(1)}.
        </p>
      )}
      {open && (
        <OpeningText
          detail={detail}
          title={(whole ?? task).title}
          agents={agents}
          id={`${ids}-words`}
          label={`All that ${name} gets`}
          failed="Couldn’t load the text. Hide it and show it again."
        />
      )}
      {error && (
        <p className="bold-home-ask-error" role="alert">
          {error}
        </p>
      )}
      <div className="bold-home-ask-do">
        {startButtons(task, now).map(({ action, label }, index) => (
          <button
            key={action}
            type="button"
            className={index === 0 ? 'btn primary' : 'btn ghost'}
            aria-label={`${label} “${title}”`}
            // Open but not read yet: nobody starts a text they can't see.
            disabled={busy || (!whole && (open || (task.readFirst === true && read === null)))}
            onClick={() =>
              void start(whole?.updatedAt ?? read ?? task.updatedAt, action).then(
                (ok) => ok && onStarted(),
              )
            }
          >
            {busy && index === 0 ? 'Starting…' : label}
          </button>
        ))}
        {task.need?.newChatWith && (
          <CleanChat onHome agentId={task.need.newChatWith} disabled={busy} />
        )}
        <button
          type="button"
          className="btn ghost"
          aria-expanded={open}
          aria-controls={open ? `${ids}-words` : undefined}
          onClick={() => setOpen((value) => !value)}
        >
          {open ? 'Hide the text' : 'Show the text'}
        </button>
        <Link className="bold-home-open" to={boldTaskLink(task.id)}>
          Open task
        </Link>
      </div>
    </section>
  )
}
