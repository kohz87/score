import { words } from './use-board-choice.ts'

/** "Choose several" is on: how many there are, and its end. Under the canvas, so that no card moves when it comes or goes. */
export function BoardChoosing({ count, onDone }: { count: number; onDone: () => void }) {
  return (
    <div className="board-choosing" role="group" aria-label="Choose several">
      <p>
        <strong>{words(count)}</strong> <span>Tap cards to add them or to leave them out.</span>
      </p>
      <button type="button" className="btn primary" onClick={onDone}>
        Done
      </button>
    </div>
  )
}
