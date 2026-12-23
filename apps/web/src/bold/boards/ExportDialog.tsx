import { useRef, useState } from 'react'
import { copyText } from '../../data/clipboard.ts'
import { MoveFrame } from '../move-from-hermes/MoveFrame.tsx'
import type { BoardView } from './board-view.ts'
import { fileNameOf, pngBlob, pngSize, saveFile, svgBlob } from './export-file.ts'
import { mermaidOf } from './export-mermaid.ts'
import { EXPORT_FONT, LETTER, svgOf, type Measure } from './export-svg.ts'

/** The wider of the page's own letters and those a picture gets, for a picture can't use the page's. */
function browserMeasure(): Measure | undefined {
  const pen = document.createElement('canvas').getContext?.('2d')
  if (!pen) return undefined
  return (text, bold) =>
    Math.max(
      ...[EXPORT_FONT, 'Arial, sans-serif'].map((font) => {
        pen.font = `${bold ? '600 ' : ''}${LETTER}px ${font}`
        return pen.measureText(text).width
      }),
    )
}

/** The board as it was when the dialog opened: as Mermaid text, as an SVG and as a picture. */
export function ExportDialog({
  name,
  view,
  onClose,
}: {
  name: string
  view: BoardView
  onClose: () => void
}) {
  const [board] = useState(() => ({
    items: view.items.map(({ item }) => item),
    links: view.links,
  }))
  const [mermaid] = useState(() => mermaidOf(board))
  const [said, setSaid] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const text = useRef<HTMLTextAreaElement>(null)
  const draw = () => svgOf(board, browserMeasure())

  async function copy() {
    if (await copyText(mermaid)) return setSaid('Copied.')
    text.current?.focus()
    text.current?.select()
    setSaid('Your browser doesn’t let Score copy. The text is selected: press Control C.')
  }
  function saveSvg() {
    saveFile(svgBlob(draw().svg), fileNameOf(name, 'svg'))
    setSaid('The SVG is in your downloads.')
  }
  async function savePng() {
    setBusy(true)
    setSaid(null)
    const { svg, ...drawn } = draw()
    const size = pngSize(drawn)
    try {
      saveFile(await pngBlob(svg, size), fileNameOf(name, 'png'))
      setSaid(
        size.smaller
          ? 'The PNG is in your downloads. The board is large, so the picture is made smaller. The SVG stays sharp at any size.'
          : 'The PNG is in your downloads.',
      )
    } catch {
      setSaid('Your browser couldn’t make the picture. Download the SVG instead.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <MoveFrame
      title="Export board"
      onClose={onClose}
      foot={
        <>
          <button type="button" className="btn ghost" onClick={onClose}>
            Close
          </button>
          <button
            type="button"
            className="btn ghost"
            disabled={busy}
            onClick={() => void savePng()}
          >
            {busy ? 'Drawing…' : 'Download PNG'}
          </button>
          <button type="button" className="btn ghost" onClick={saveSvg}>
            Download SVG
          </button>
          <button type="button" className="btn primary" onClick={() => void copy()}>
            Copy
          </button>
        </>
      }
    >
      <label className="board-export">
        <span>Mermaid</span>
        <textarea
          ref={text}
          className="field"
          rows={10}
          readOnly
          spellCheck={false}
          value={mermaid}
        />
      </label>
      <p role="status">{said}</p>
    </MoveFrame>
  )
}
