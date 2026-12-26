import { useMemo, useRef, useState } from 'react'
import { useStreamQuery } from '../data/query-client.ts'
import { useMediaQuery } from '../data/use-media.ts'
import { agentsQuery, roomsQuery } from '../routes/chat/queries.ts'
import { agentDisplayName, onTeam } from './bold-agents.ts'
import { BOARD_PLACES, filterTasks, groupTasks, roomChoices } from './bold-tasks-model.ts'
import { allTasksQuery, useTaskDetail } from './room/task-queries.ts'
import { NewTaskDialog } from './BoldTaskEdit.tsx'
import { Column } from './BoldTasksCards.tsx'
import { TaskGone } from './BoldTaskGone.tsx'
import { StopTaskDialog } from './BoldTaskStop.tsx'
import { TaskPanel } from './BoldTasksPanel.tsx'
import { Sheet } from './BoldTasksSheet.tsx'
import { roomName, type Lookup } from './bold-tasks-page-model.ts'
import { useBoardDrag } from './use-board-drag.ts'
import { useOpenTask } from './use-open-task.ts'
import { useTaskMover } from './use-task-mover.ts'
import './bold-tasks.css'

// The Tasks board as in the v2 prototype (RT.U1-10): four equal columns, a card's place changed by dragging it or by its
// menu, the details of the task in the address (`/b/tasks/:taskId`) in a sheet over the page. New task, Edit, Archive and the finer moves: BoldTaskEdit.tsx.

const PHONE = '(max-width: 600px)'
// Below this the four columns don't fit side by side, and Needs you can stand outside the window.
const SCROLLS = '(max-width: 1000px)'

export function BoldTasksPage() {
  const phone = useMediaQuery(PHONE)
  const scrolls = useMediaQuery(SCROLLS)
  const tasksState = useStreamQuery(allTasksQuery)
  const agentsState = useStreamQuery(agentsQuery)
  const roomsState = useStreamQuery(roomsQuery)
  const agents = useMemo(() => (agentsState.data ?? []).filter(onTeam), [agentsState.data])
  const rooms = useMemo(() => roomsState.data?.rooms ?? [], [roomsState.data])
  const lookup = useMemo<Lookup>(() => ({ agents, rooms }), [agents, rooms])
  // An archived task leaves the board at once; the stream and the refetch then agree.
  const [archivedIds, setArchivedIds] = useState<string[]>([])
  const [making, setMaking] = useState(false)
  const [createdNote, setCreatedNote] = useState<string | null>(null)
  const all = useMemo(
    () =>
      (tasksState.data?.tasks ?? []).filter(
        (task) => task.hermesStatus !== 'archived' && !archivedIds.includes(task.id),
      ),
    [tasksState.data, archivedIds],
  )
  const [agentFilter, setAgentFilter] = useState<string | null>(null)
  const [roomFilter, setRoomFilter] = useState<string | null>(null)
  const [wordsFor, setWordsFor] = useState<string | null>(null)
  const { openId, open, close } = useOpenTask()
  const [whenFor, setWhenFor] = useState<string | null>(null)
  const pick = (id: string, asks: 'words' | 'when' | null = null) => {
    setWordsFor(asks === 'words' ? id : null)
    setWhenFor(asks === 'when' ? id : null)
    open(id)
  }
  const mover = useTaskMover(all, (task) => pick(task.id, 'words'))
  const board = useRef<HTMLElement>(null)
  const drag = useBoardDrag(board, all, mover)
  const { attach, onPointerDown } = drag

  const roomIds = useMemo(() => roomChoices(all), [all])
  const activeRoom = roomFilter !== null && roomIds.includes(roomFilter) ? roomFilter : null
  const visible = useMemo(
    () => filterTasks(all, { agent: agentFilter, room: activeRoom }),
    [all, agentFilter, activeRoom],
  )
  const grouped = groupTasks(visible, mover.placeOf)
  const waiting = grouped.needs_you.length
  const listed = all.find((task) => task.id === openId)
  const archived = tasksState.data?.tasks.find((task) => task.id === openId && task !== listed)
  // The list doesn't have it: it was just made, it is gone, or it never was.
  const asked = useTaskDetail(tasksState.data && !listed && !archived ? openId : null)
  const left = archived ?? (asked.data?.hermesStatus === 'archived' ? asked.data : undefined)
  const selected = listed ?? (left ? undefined : asked.data)
  const loading = tasksState.status === 'pending' && !tasksState.data
  const failed = tasksState.status === 'error' && !tasksState.data

  return (
    <div className="bold-page bold-tb" data-ui-page="tasks">
      <header className="bold-tb-top">
        <div className="pagehead">
          <h1>Tasks</h1>
          {all.length > 0 && (
            <select
              className="bold-tb-filter"
              aria-label="Filter by agent"
              value={agentFilter ?? ''}
              onChange={(event) => setAgentFilter(event.target.value || null)}
            >
              <option value="">Everyone</option>
              {agents.map((agent) => (
                <option key={agent.id} value={agent.id}>
                  {agentDisplayName(agent)}
                </option>
              ))}
            </select>
          )}
          {roomIds.length > 0 && (
            <select
              className="bold-tb-filter"
              aria-label="Filter by room"
              value={activeRoom ?? ''}
              onChange={(event) => setRoomFilter(event.target.value || null)}
            >
              <option value="">All rooms</option>
              {roomIds.map((id) => (
                <option key={id} value={id}>
                  {roomName(lookup, id)}
                </option>
              ))}
            </select>
          )}
          <button type="button" className="btn primary bold-tb-new" onClick={() => setMaking(true)}>
            <span aria-hidden="true">+</span> New task
          </button>
        </div>
        <p className="bold-lede">
          Every job the team has, across all chats. Drag a card to move it (on a touch screen hold
          it first), or use its menu.
        </p>
      </header>

      {making && (
        <NewTaskDialog
          agents={agents}
          rooms={rooms}
          tasks={all}
          onClose={() => setMaking(false)}
          onCreated={(made) => {
            setMaking(false)
            pick(made.id)
            setCreatedNote(
              made.startFailed
                ? `Created “${made.title}”. It couldn’t start yet: move it to Doing to try again.`
                : null,
            )
          }}
        />
      )}
      {createdNote && <p role="status">{createdNote}</p>}

      {loading && <p role="status">Reading tasks…</p>}
      {failed && (
        <p className="page-empty" role="alert">
          Couldn’t read the tasks. Try again in a moment.
        </p>
      )}
      {all.length > 0 && visible.length === 0 && <p role="status">No tasks match this filter.</p>}
      {scrolls && waiting > 0 && (
        <button
          type="button"
          className="bold-tb-pill bold-tb-jump"
          data-protected="inline-flex"
          onClick={() =>
            board.current
              ?.querySelector('[data-column="needs_you"]')
              ?.scrollIntoView?.({ inline: 'start', block: 'nearest' })
          }
        >
          {waiting} {waiting === 1 ? 'task needs' : 'tasks need'} you
        </button>
      )}

      {tasksState.data && (
        <div className="bold-tb-board" ref={attach} onPointerDown={onPointerDown}>
          {BOARD_PLACES.map(({ id, title }) => (
            <Column
              key={id}
              id={id}
              title={title}
              tasks={grouped[id]}
              none={
                all.length === 0 && id === 'todo'
                  ? 'No tasks yet. Add one here, or ask an agent for it in a chat.'
                  : 'No tasks'
              }
              lookup={lookup}
              mover={mover}
              drag={drag}
              onPick={pick}
              onWhen={(one) => pick(one, 'when')}
            />
          ))}
        </div>
      )}
      {tasksState.data && openId !== null && (
        <Sheet side={!phone} onClose={close}>
          {selected ? (
            <TaskPanel
              key={selected.id}
              task={selected}
              tasks={all}
              lookup={lookup}
              mover={mover}
              words={wordsFor === selected.id}
              when={whenFor === selected.id}
              onWhen={(on) => setWhenFor(on ? selected.id : null)}
              onClose={close}
              onArchived={() => {
                setArchivedIds((ids) => [...ids, selected.id])
                close()
              }}
            />
          ) : (
            <TaskGone
              archived={left !== undefined}
              title={left?.title}
              error={asked.error}
              onRetry={() => void asked.refetch()}
              onClose={close}
            />
          )}
        </Sheet>
      )}
      {mover.asking && <StopTaskDialog {...mover.asking} onAnswer={mover.answer} />}
    </div>
  )
}
