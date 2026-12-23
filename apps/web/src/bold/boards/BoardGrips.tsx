import type { Box } from './board-geometry.ts'
import { gripBoxes } from './board-size.ts'
import { useMediaQuery } from '../../data/use-media.ts'

/** The corners and sides by which the chosen card is made larger or smaller: above all cards, and as large at every zoom. */
export function BoardGrips({ id, box, zoom }: { id: string; box: Box; zoom: number }) {
  const finger = useMediaQuery('(pointer: coarse)')
  return gripBoxes(box, zoom, finger).map(({ grip, x, y, w, h }) => (
    <span
      key={grip}
      className="board-grip"
      data-board-grip={grip}
      data-grip-of={id}
      aria-hidden="true"
      style={{ left: x, top: y, width: w, height: h }}
    >
      {grip.length === 2 && (
        <span
          className="board-grip-dot"
          style={{
            left: (grip.includes('w') ? box.x : box.x + box.w) - x,
            top: (grip.includes('n') ? box.y : box.y + box.h) - y,
            // The board is scaled, and this isn't to be.
            transform: `translate(-50%, -50%) scale(${1 / zoom})`,
          }}
        />
      )}
    </span>
  ))
}
