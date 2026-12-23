import { LoadProblem } from '../../components/LoadProblem.tsx'
import { ApiError } from '../../data/api.ts'

export function lostWords(waiting: number): string {
  if (waiting === 0) return 'Not connected. What others draw shows when it is back.'
  return waiting === 1
    ? 'Not connected. Your last change is sent when it is back.'
    : `Not connected. Your last ${waiting} changes are sent when it is back.`
}

/** One line under the canvas, so that nothing on it moves when the line comes or goes. */
export function BoardStatus({
  connected,
  waiting,
  error,
  notice,
  onNotice,
}: {
  connected: boolean
  waiting: number
  error: unknown
  notice: string | null
  onNotice: () => void
}) {
  const refused = error instanceof ApiError && error.status === 401
  return (
    <div className="board-status" role="status">
      {refused ? (
        <LoadProblem error={error} what="this board" />
      ) : (
        !connected && <p>{lostWords(waiting)}</p>
      )}
      {notice !== null && (
        <p>
          {notice}{' '}
          <button type="button" className="link" onClick={onNotice}>
            Close
          </button>
        </p>
      )}
    </div>
  )
}
