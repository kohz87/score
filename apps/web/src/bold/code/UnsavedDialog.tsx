import { MoveFrame } from '../move-from-hermes/MoveFrame.tsx'
import { nameOf, written } from './code-words.ts'

/** Commit was pressed, and staged files have a text in their tabs that is on no disk yet. */
export function UnsavedDialog({
  paths,
  onSave,
  onWithout,
  onClose,
}: {
  paths: readonly string[]
  onSave: () => void
  onWithout: () => void
  onClose: () => void
}) {
  const one = paths.length === 1
  return (
    <MoveFrame
      title={
        one
          ? `${written(nameOf(paths[0]!))} has changes you haven’t saved`
          : `${paths.length} files have changes you haven’t saved`
      }
      onClose={onClose}
      foot={
        <>
          <button type="button" className="btn ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn ghost" onClick={onWithout}>
            Commit without {one ? 'it' : 'them'}
          </button>
          <button type="button" className="btn primary" onClick={onSave}>
            Save and commit
          </button>
        </>
      }
    >
      {paths.map((path) => (
        <code key={path} className="code-block">
          {written(path)}
        </code>
      ))}
      <p>
        Without {one ? 'it' : 'them'}, the commit has what was staged before, and your text stays in
        the tab.
      </p>
    </MoveFrame>
  )
}
