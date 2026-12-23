import { useRef, useState } from 'react'
import { copyText } from '../../data/clipboard.ts'
import { MoveFrame } from '../move-from-hermes/MoveFrame.tsx'
import type { BoardView } from './board-view.ts'
import { fileNameOf, pngBlob, pngSize, saveFile, svgBlob } from './export-file.ts'
import { mermaidOf } from './export-mermaid.ts'
import { picturesOf } from './export-pictures.ts'
import { EXPORT_FONT, LETTER, svgOf, type Measure } from './export-svg.ts'
import { loadPicture, pictureData, redrawn } from './read-picture.ts'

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
  const [busy, setBusy] = useState<'svg' | 'png' | null>(null)
  const text = useRef<HTMLTextAreaElement>(null)

  async function copy() {
    if (await copyText(mermaid)) return setSaid('Copied.')
    text.current?.focus()
    text.current?.select()
    setSaid('Your browser doesn’t let Score copy. The text is selected: press Control C.')
  }
  async function save(kind: 'svg' | 'png') {
    setBusy(kind)
    setSaid(null)
    try {
      const { pictures, smaller, missing } = await picturesOf(board.items, {
        ...{ load: loadPicture, redraw: redrawn, toData: pictureData },
      })
      const { svg, ...drawn } = svgOf(board, browserMeasure(), pictures)
      const size = pngSize(drawn)
      saveFile(kind === 'svg' ? svgBlob(svg) : await pngBlob(svg, size), fileNameOf(name, kind))
      setSaid(
        [
          `The ${kind.toUpperCase()} is in your downloads.`,
          ...(kind === 'png' && size.smaller
            ? [
                'The board is large, so the picture is made smaller. The SVG stays sharp at any size.',
              ]
            : []),
          ...(smaller ? ['Its images were made smaller, so that the file isn’t too large.'] : []),
          ...(missing === 1 ? ['1 image couldn’t be loaded and is an empty field.'] : []),
          ...(missing > 1 ? [`${missing} images couldn’t be loaded and are empty fields.`] : []),
        ].join(' '),
      )
    } catch {
      setSaid(
        kind === 'svg'
          ? 'Your browser couldn’t make the file: the images are too many or too large.'
          : 'Your browser couldn’t make the picture. Download the SVG instead.',
      )
    } finally {
      setBusy(null)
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
            disabled={busy !== null}
            onClick={() => void save('png')}
          >
            {busy === 'png' ? 'Drawing…' : 'Download PNG'}
          </button>
          <button
            type="button"
            className="btn ghost"
            disabled={busy !== null}
            onClick={() => void save('svg')}
          >
            {busy === 'svg' ? 'Drawing…' : 'Download SVG'}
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
