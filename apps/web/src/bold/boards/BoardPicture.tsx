import { useState } from 'react'
import { pictureAddress } from './read-picture.ts'

/** The picture of an image. The browser fetches it once it is near what is seen, and decodes it beside everything else. */
export function BoardPicture({ mediaId }: { mediaId: string }) {
  const [state, setState] = useState({ failed: false, loaded: false, tries: 0 })
  if (state.failed)
    return (
      <div className="board-picture-lost">
        <p>The picture can’t be loaded.</p>
        <button
          type="button"
          className="btn ghost"
          onClick={() =>
            setState(({ tries }) => ({ failed: false, loaded: false, tries: tries + 1 }))
          }
        >
          Try again
        </button>
      </div>
    )
  return (
    <img
      key={state.tries}
      className="board-picture"
      src={pictureAddress(mediaId)}
      // The group around it has its name.
      alt=""
      loading="lazy"
      decoding="async"
      draggable={false}
      data-loaded={state.loaded || undefined}
      onLoad={() => setState((now) => ({ ...now, loaded: true }))}
      onError={() => setState((now) => ({ ...now, failed: true }))}
    />
  )
}
