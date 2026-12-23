import type { AgentSummary } from '@score/contract'
import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router'
import { AgentGlyph } from '../../components/AgentGlyph.tsx'
import { LoadProblem } from '../../components/LoadProblem.tsx'
import { useStreamQuery } from '../../data/query-client.ts'
import { agentsQuery } from '../../routes/chat/queries.ts'
import { onTeam } from '../bold-agents.ts'
import { boldBoardLink } from '../bold-links.ts'
import { BoardMenu, NameDialog } from './BoardMenu.tsx'
import { useBoardList } from './boards-queries.ts'
import { OpenBoard } from './OpenBoard.tsx'
import { remember, remembered } from './remembered.ts'
import './boards.css'

const NO_AGENTS: AgentSummary[] = []

/** `/b/boards` opens the board that was open last; `/b/boards/:boardId` one of them (RT.U2-4). */
export function BoardsPage() {
  const { boardId } = useParams()
  const navigate = useNavigate()
  const agents = useStreamQuery(agentsQuery).data ?? NO_AGENTS
  const list = useBoardList()
  const [making, setMaking] = useState(false)
  const boards = list.data ?? []
  const last = remembered('board')
  /** The board that is open at `/b/boards`: it stays when somebody deletes it, for what was typed there may stand nowhere else. */
  const [stays, setStays] = useState<string | null>(null)
  const open = boardId ?? stays ?? (boards.find(({ id }) => id === last) ?? boards[0])?.id
  const now = boardId === undefined ? (open ?? null) : null
  if (stays !== now) setStays(now)
  const board = boards.find(({ id }) => id === open)
  useEffect(() => {
    if (board) remember('board', board.id)
  }, [board])
  const show = (id: string) => void navigate(boldBoardLink(id))
  const face = agents.find(onTeam)
  return (
    <div className="page board-page" data-ui-page="boards">
      <header className="board-head">
        <h1>Boards</h1>
        <BoardMenu
          boards={list.data}
          board={board}
          onOpen={show}
          onDeleted={() => {
            setStays(null)
            void navigate(boldBoardLink(), { replace: true })
          }}
        />
        <span className="board-gap" />
        <span className="board-hint">
          {face && <AgentGlyph agent={face} size="xs" bare decorative />} agents can draw here too
        </span>
      </header>
      {open !== undefined ? (
        <OpenBoard key={open} boardId={open} name={board?.name ?? 'Board'} agents={agents} />
      ) : (
        <div className="board-note">
          {list.isError ? (
            <LoadProblem
              error={list.error}
              what="your boards"
              onRetry={() => void list.refetch()}
            />
          ) : list.isPending ? (
            <p role="status">Loading your boards…</p>
          ) : (
            <>
              <p>No boards yet. Make one, and draw on it together with your agents.</p>
              <button type="button" className="btn primary" onClick={() => setMaking(true)}>
                New board
              </button>
            </>
          )}
        </div>
      )}
      {making && <NameDialog onDone={show} onClose={() => setMaking(false)} />}
    </div>
  )
}
