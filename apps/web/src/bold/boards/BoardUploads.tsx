import type { RefObject } from 'react'
import { IMAGE_TYPES, type Upload } from './board-uploads.ts'

/** From this width on the word has room on the picture; on a smaller one it would lie on the next picture. */
const CANCEL_FITS = 120

/** Images on their way: where they will lie, with how much of them is out, or why they aren't there. */
export function BoardUploads({
  list,
  onAgain,
  onDrop,
}: {
  list: readonly Upload[]
  onAgain: (key: string) => void
  onDrop: (key: string) => void
}) {
  return list.map(({ key, name, url, box, part, problem }) => (
    <div
      key={key}
      className="board-upload"
      data-failed={problem !== null || undefined}
      style={{
        ...{ left: box.x, top: box.y },
        // Why it failed needs less room than the picture, or more.
        ...(problem === null && { width: box.w, height: box.h }),
      }}
    >
      {problem === null ? (
        <>
          <img src={url} alt="" draggable={false} />
          <div
            className="board-upload-bar"
            role="progressbar"
            aria-label={`Uploading ${name}`}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(part * 100)}
          >
            <span style={{ width: `${part * 100}%` }} />
          </div>
          <button
            type="button"
            className={
              box.w < CANCEL_FITS ? 'board-upload-cancel board-upload-x' : 'btn board-upload-cancel'
            }
            aria-label={`Cancel the upload of ${name}`}
            onClick={() => onDrop(key)}
          >
            {box.w < CANCEL_FITS ? '×' : 'Cancel'}
          </button>
        </>
      ) : (
        <>
          <p>{problem}</p>
          <div className="board-upload-acts">
            <button type="button" className="btn ghost" onClick={() => onAgain(key)}>
              Try again
            </button>
            <button type="button" className="btn ghost" onClick={() => onDrop(key)}>
              Remove
            </button>
          </div>
        </>
      )}
    </div>
  ))
}

/** The file chooser behind "+ Image". A phone offers its photos and its camera. */
export function ImageChooser({
  field,
  onFiles,
}: {
  field: RefObject<HTMLInputElement | null>
  onFiles: (files: File[]) => void
}) {
  return (
    <input
      ref={field}
      type="file"
      hidden
      multiple
      accept={IMAGE_TYPES.join(',')}
      aria-label="Choose images"
      onChange={(event) => {
        const files = [...(event.target.files ?? [])]
        // The same file may be chosen once more.
        event.target.value = ''
        if (files.length) onFiles(files)
      }}
    />
  )
}
