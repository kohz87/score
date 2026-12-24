import { useId, useMemo, useState, type KeyboardEvent } from 'react'
import { LoadProblem } from '../../../components/LoadProblem.tsx'
import { useNames } from '../code-queries.ts'
import { nameOf, parentOf, written } from '../code-words.ts'
import type { FolderKey } from '../tabs-model.ts'
import { QuickBox } from './QuickBox.tsx'
import { askedFor, rankFiles, type Ranked } from './rank-files.ts'

/** Ctrl+P: a name is typed, the nearest file is first. */
export function GoToFile({
  folder,
  open,
  onOpen,
  onClose,
}: {
  folder: FolderKey
  /** Paths of the tabs, the one that is shown first. */
  open: readonly string[]
  onOpen: (path: string, line: number | null) => void
  onClose: () => void
}) {
  const id = useId()
  const [typed, setTyped] = useState('')
  const [chosen, setChosen] = useState(0)
  const names = useNames(folder)
  const { words, line } = askedFor(typed)
  const files = names.data?.files
  const { shown, count } = useMemo(() => rankFiles(files ?? [], words, open), [files, words, open])
  const at = Math.min(chosen, shown.length - 1)
  const go = (one: Ranked | undefined) => one && onOpen(one.path, line)

  function onKeyDown(event: KeyboardEvent) {
    // The Enter that ends a word of a Japanese or Chinese keyboard isn't one of ours.
    if (event.nativeEvent.isComposing) return
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key]
    if (step !== undefined && shown.length > 0) {
      event.preventDefault()
      setChosen((at + step + shown.length) % shown.length)
    } else if (event.key === 'Enter') {
      event.preventDefault()
      go(shown[at])
    }
  }
  return (
    <QuickBox label="Go to a file" onClose={onClose}>
      <input
        className="field code-quick-field"
        role="combobox"
        aria-label="Name of a file"
        aria-expanded={shown.length > 0}
        aria-controls={`${id}-list`}
        aria-activedescendant={shown.length > 0 ? `${id}-${at}` : undefined}
        placeholder="Name of a file"
        {...{ autoComplete: 'off', spellCheck: false, autoCapitalize: 'off', autoFocus: true }}
        value={typed}
        onChange={(event) => {
          setTyped(event.target.value)
          setChosen(0)
        }}
        onKeyDown={onKeyDown}
      />
      {names.isError && !files ? (
        <LoadProblem
          className="code-note"
          error={names.error}
          what="the files of this folder"
          onRetry={() => void names.refetch()}
        />
      ) : (
        <p className="code-quick-state" role="status">
          {!files
            ? 'Looking through the folder…'
            : shown.length === 0
              ? 'No file with that name.'
              : count > shown.length
                ? `The nearest ${shown.length} of ${count.toLocaleString('en-US')} files`
                : ''}
        </p>
      )}
      <div id={`${id}-list`} role="listbox" aria-label="Files" className="code-quick-list">
        {shown.map((one, index) => (
          <div
            key={one.path}
            id={`${id}-${index}`}
            ref={index === at ? (row) => row?.scrollIntoView?.({ block: 'nearest' }) : undefined}
            role="option"
            aria-selected={index === at}
            className="code-quick-row"
            title={written(one.path)}
            onClick={() => go(one)}
          >
            <span className="code-quick-name">
              <Marked {...one} from={one.path.length - nameOf(one.path).length} />
            </span>
            <span className="code-quick-where">
              <Marked {...one} from={0} to={parentOf(one.path).length} />
            </span>
          </div>
        ))}
      </div>
      {names.data?.cut && <p className="code-quick-state">{names.data.cut}</p>}
    </QuickBox>
  )
}

/** A part of the path with the typed letters set off. */
function Marked({ path, marks, from, to = path.length }: Ranked & { from: number; to?: number }) {
  const pieces: { text: string; on: boolean }[] = []
  for (let at = from; at < to; at++) {
    const on = marks.has(at)
    const last = pieces.at(-1)
    if (last?.on === on) last.text += path[at]
    else pieces.push({ text: path[at]!, on })
  }
  return pieces.map(({ text, on }, at) =>
    on ? <b key={at}>{written(text)}</b> : <span key={at}>{written(text)}</span>,
  )
}
