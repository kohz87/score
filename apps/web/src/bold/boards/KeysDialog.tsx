import { MoveFrame } from '../move-from-hermes/MoveFrame.tsx'
import { capsOf, KEYS } from './board-keys.ts'

/** What each key does on the canvas, from the table the keyboard itself goes by. */
export function KeysDialog({ onClose }: { onClose: () => void }) {
  return (
    <MoveFrame
      title="Keys"
      onClose={onClose}
      foot={
        <button type="button" className="btn ghost" onClick={onClose}>
          Close
        </button>
      }
    >
      <p className="board-keys-when">
        With the mouse: double-click a card to edit its text, drag it to move it, pull a corner to
        change its size.
      </p>
      <p className="board-keys-when">
        The keys work once you have clicked the board or reached it with Tab.
      </p>
      <dl className="board-keys">
        {KEYS.map((row) => (
          <div key={row.words}>
            <dt>
              {capsOf(row).map((cap) => (
                <kbd key={cap} className="kbd">
                  {cap}
                </kbd>
              ))}
            </dt>
            <dd>{row.words}</dd>
          </div>
        ))}
      </dl>
    </MoveFrame>
  )
}
