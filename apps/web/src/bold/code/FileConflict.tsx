import { useMemo, useState } from 'react'
import { lineDiff } from '../../routes/knowledge/line-diff.ts'
import type { OpenFile } from './tabs-model.ts'

/** Lines around a change that are shown with it. */
const AROUND = 3

const SIGN = { same: ' ', added: '+', removed: '−', cut: '…' }
const SAID = { same: '', added: 'yours: ', removed: 'on the disk: ', cut: '' }

/** What is different between the disk and one's own text; long pieces that are the same are left out. */
function Compare({ theirs, mine }: { theirs: string; mine: string }) {
  const lines = useMemo(() => {
    const all = lineDiff(theirs, mine)
    const near = new Set<number>()
    all.forEach(({ kind }, at) => {
      if (kind !== 'same') for (let i = at - AROUND; i <= at + AROUND; i++) near.add(i)
    })
    const shown: { kind: keyof typeof SIGN; text: string; at: number }[] = []
    all.forEach((line, at) => {
      if (near.has(at)) shown.push({ ...line, at })
      else if (near.has(at - 1)) shown.push({ kind: 'cut', text: '', at })
    })
    return shown
  }, [theirs, mine])
  if (lines.length === 0) return <p>Both have the same lines.</p>
  return (
    <div className="code-compare" role="region" aria-label="The two versions" tabIndex={0}>
      <p>
        <span data-kind="removed">− on the disk</span> <span data-kind="added">+ yours</span>
      </p>
      <pre>
        {lines.map(({ kind, text, at }) => (
          <div key={at} data-kind={kind}>
            <span aria-hidden="true">{SIGN[kind]} </span>
            <span className="sr-only">{SAID[kind]}</span>
            {text}
          </div>
        ))}
      </pre>
    </div>
  )
}

/** Somebody else changed or deleted the file, and there is something to lose: the person chooses. */
export function FileConflict({
  file,
  who,
  locked,
  onKeepMine,
  onTakeTheirs,
}: {
  file: OpenFile
  /** The agent that is in this file, when it is known. */
  who: string | null
  /** Nothing can be saved in this folder now. */
  locked: boolean
  onKeepMine: () => void
  onTakeTheirs: () => void
}) {
  const [comparing, setComparing] = useState(false)
  const { disk } = file
  if (!disk) return null
  const someone = who ?? 'Somebody'
  if (disk.gone)
    return (
      <div className="code-conflict" role="alert">
        <p>This file is gone from the disk. Its text is still here.</p>
        <button type="button" className="btn sm" disabled={locked} onClick={onKeepMine}>
          Save again as a new file
        </button>
      </div>
    )
  return (
    <div className="code-conflict" role="alert">
      <p>
        {disk.text === null
          ? `${someone} changed this file since you opened it, and it is no text any more.`
          : `${someone} changed this file since you opened it.`}
      </p>
      {disk.text !== null && (
        <button
          type="button"
          className="btn sm"
          aria-expanded={comparing}
          onClick={() => setComparing(!comparing)}
        >
          Compare
        </button>
      )}
      <button type="button" className="btn sm" disabled={locked} onClick={onKeepMine}>
        Keep mine
      </button>
      {disk.text !== null && (
        <button type="button" className="btn sm" onClick={onTakeTheirs}>
          Take theirs
        </button>
      )}
      {comparing && disk.text !== null && <Compare theirs={disk.text} mine={file.text ?? ''} />}
    </div>
  )
}
