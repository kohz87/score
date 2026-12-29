import type { GoalGitLook, GoalGitOut } from '@score/contract'
import { useRef, useState, type ReactNode } from 'react'

// What the first version of a folder would have (decision 258): three lines with their counts, each of which opens in the same place,
// and a field that finds any name. The place has one height and every row one line, so nothing in the window moves.

export const many = (n: number) => `${n.toLocaleString('en')} ${n === 1 ? 'file' : 'files'}`

const WHY: Record<GoalGitOut['why'], string> = {
  ...{ shape: 'holds a key', key: 'may hold a key', password: 'may hold a password' },
  ...{ packages: 'can be loaded again', again: 'can be made again' },
  ...{ ignored: 'on your ignore list', large: 'larger than 50 MB' },
  ...{ link: 'leads out of the folder', repository: 'has its own Git', unread: 'can’t be read' },
  name: 'Git never saves this name',
}
const LIST = {
  new: 'What is left out is written into the new “.gitignore”',
  more: 'What is left out is added to your “.gitignore”',
  same: null,
}
const PER_PAGE = 7

/** The person's word against the usual. `list`: which of the two it is in. */
export type Choose = (list: 'save' | 'leave', name: string, isChosen: boolean) => void
interface Line {
  name: string
  /** What the row says: the path, or a name and how often. */
  text?: string
  note?: string
  isWarning?: boolean
  /** `isSaved`: as it is now, so the button offers the other. */
  choice?: { list: 'save' | 'leave'; isSaved: boolean }
}
const SECTIONS = {
  maybe: ['May hold a password', 'Saved, unless you leave it out.'],
  out: ['Left out', 'Keys, packages, and what your ignore list names.'],
  saved: ['Saved', 'Every file of the first version.'],
} as const
type Section = keyof typeof SECTIONS

function linesOf({ maybe, out, names }: GoalGitLook): Record<Section, Line[]> {
  const loose = 'another list lets it in'
  const unsure = new Map(maybe.map((one) => [one.name, WHY[one.why]]))
  return {
    maybe: maybe.map(({ name, why, isOut, isLoose }) => ({
      name,
      note: isOut ? (isLoose ? loose : 'left out') : WHY[why],
      isWarning: !isOut || isLoose,
      choice: { list: 'leave', isSaved: !isOut },
    })),
    out: out.map(({ name, count, why, isLoose, isSaved, canSave }) => ({
      name,
      ...(count > 1 && { text: `${name} in ${count.toLocaleString('en')} places` }),
      note: isSaved ? 'saved' : isLoose ? `${WHY[why]}, ${loose}` : WHY[why],
      isWarning: isSaved || isLoose || ['shape', 'key', 'password'].includes(why),
      ...(canSave && { choice: { list: 'save', isSaved } }),
    })),
    saved: names.map((name) => ({ name, note: unsure.get(name), isWarning: true })),
  }
}
/** Every row once, the first of those with one name. */
function allOf({ maybe, out, saved }: Record<Section, Line[]>): Line[] {
  const known = new Set([...maybe, ...out].map(({ name }) => name))
  return [...maybe, ...out, ...saved.filter(({ name }) => !known.has(name))]
}
/** What a line of the first page says at its end. */
function countsOf({ maybe, out, outMore, names }: GoalGitLook): Record<Section, string> {
  const n = (count: number) => count.toLocaleString('en')
  const left = maybe.filter((one) => one.isOut).length
  const saved = out.filter((one) => one.isSaved).length
  const all = out.reduce((sum, one) => sum + one.count, outMore)
  return {
    maybe: `${n(maybe.length)}${left > 0 ? ` · ${n(left)} left out` : ''}`,
    out: `${n(all)}${saved > 0 ? ` · ${n(saved)} saved` : ''}`,
    saved: n(names.length),
  }
}

/** `look` null: Score is still looking for the first time. `isBusy`: it looks again, after a choice. `alert`: in the place of the words. */
export function Look({
  look,
  isBusy,
  choose,
  alert,
}: {
  look: GoalGitLook | null
  isBusy: boolean
  choose: Choose
  alert: ReactNode
}) {
  const [open, setOpen] = useState<Section | null>(null)
  const [search, setSearch] = useState('')
  const [at, setAt] = useState(0)
  const first = useRef<HTMLDivElement>(null)
  const go = (section: Section | null) => {
    setOpen(section)
    setSearch('')
    setAt(0)
  }
  const wanted = search.trim().toLowerCase()
  const lines = look && linesOf(look)
  const rows = lines && (open === null ? allOf(lines) : lines[open])
  const found = rows?.filter(({ name }) => name.toLowerCase().includes(wanted)) ?? []
  return (
    <>
      <p className="goal-mono goal-git-line">{look?.folder ?? '\u{a0}'}</p>
      <div
        ref={first}
        className="goal-git-look"
        role="region"
        aria-label="What is saved"
        tabIndex={-1}
      >
        <div className="goal-git-top">
          {open !== null && (
            <button
              type="button"
              className="btn ghost sm"
              autoFocus
              onClick={() => {
                go(null)
                first.current?.focus()
              }}
            >
              ‹ Back
            </button>
          )}
          <input
            type="search"
            aria-label="Find a file by its name"
            placeholder={
              open === null ? 'Find a file by its name' : `Find in “${SECTIONS[open][0]}”`
            }
            value={search}
            disabled={look === null}
            onChange={(event) => {
              setSearch(event.target.value)
              setAt(0)
            }}
          />
        </div>
        {look === null ? (
          <p role="status">Looking through the folder…</p>
        ) : open === null && wanted === '' ? (
          <Sections counts={countsOf(look)} open={go} />
        ) : (
          <Rows
            title={open === null ? 'Found' : SECTIONS[open][0]}
            {...{ lines: found, at, setAt, isBusy, choose }}
            unseen={open === 'out' && wanted === '' ? look.outMore : 0}
          />
        )}
      </div>
      <div className="goal-git-words">
        {alert || <p className="goal-quiet">{look && wordsOf(look)}</p>}
      </div>
    </>
  )
}
function wordsOf({ list, isSure, out, maybe }: GoalGitLook): string {
  const loose = [...out, ...maybe].filter((one) => one.isLoose).length
  return [
    LIST[list] === null ? '' : `${LIST[list]}${loose > 0 ? '.' : ', so it stays out.'}`,
    loose > 0
      ? `Another ignore list lets ${loose.toLocaleString('en')} of these in again, so a later save could take ${loose === 1 ? 'it' : 'them'}.`
      : '',
    isSure
      ? ''
      : 'Score couldn’t read your own ignore list for all projects, so look for files of it.',
    'Everything stays on this computer, and Score can miss a key or password.',
  ]
    .filter(Boolean)
    .join(' ')
}

function Sections({
  counts,
  open,
}: {
  counts: Record<Section, string>
  open: (section: Section) => void
}) {
  return (
    <ul className="goal-files">
      {(Object.keys(SECTIONS) as Section[]).map((section) => (
        <li key={section}>
          <button
            type="button"
            className="goal-git-open"
            disabled={counts[section] === '0'}
            onClick={() => open(section)}
          >
            <span>
              <b>{SECTIONS[section][0]}</b>
              <small className="goal-quiet">{SECTIONS[section][1]}</small>
            </span>
            <span className="goal-quiet">{counts[section]} ›</span>
          </button>
        </li>
      ))}
    </ul>
  )
}

/** A long path loses signs in its middle: its folder gets shorter, its name stays. */
function Name({ name, text = name }: Pick<Line, 'name' | 'text'>): ReactNode {
  const cut = text.lastIndexOf('/') + 1
  return (
    <span className="goal-mono goal-git-name" title={name}>
      <span>{text.slice(0, cut)}</span>
      <span>{text.slice(cut)}</span>
    </span>
  )
}

/** A page of these at a time. `unseen`: so many more aren't in the list. */
function Rows({
  title,
  lines,
  at,
  setAt,
  unseen,
  isBusy,
  choose,
}: {
  title: string
  lines: readonly Line[]
  at: number
  setAt: (at: number) => void
  unseen: number
  isBusy: boolean
  choose: Choose
}) {
  // After another look the list can be shorter.
  const from = at < lines.length ? at : 0
  const last = Math.min(from + PER_PAGE, lines.length)
  const n = (count: number) => count.toLocaleString('en')
  return (
    <>
      <h3>{title}</h3>
      <ul className="goal-files">
        {lines.slice(from, last).map(({ name, text, note, isWarning, choice }) => (
          <li key={text ?? name}>
            <Name name={name} text={text} />
            {note && <span className={isWarning ? 'goal-warn' : 'goal-quiet'}>{note}</span>}
            {choice && (
              <button
                type="button"
                className="btn ghost sm"
                aria-label={`${choice.isSaved ? 'Leave out' : 'Save it'}: ${name}`}
                aria-disabled={isBusy}
                onClick={() => {
                  if (isBusy) return
                  const { list, isSaved } = choice
                  choose(list, name, list === 'leave' ? isSaved : !isSaved)
                }}
              >
                {choice.isSaved ? 'Leave out' : 'Save it'}
              </button>
            )}
          </li>
        ))}
      </ul>
      <div className="goal-git-pages">
        <span className="goal-quiet" role="status">
          {lines.length === 0
            ? 'No file has this in its name.'
            : `${n(from + 1)}–${n(last)} of ${n(lines.length)}`}
          {unseen > 0 && `, and ${n(unseen)} more`}
        </span>
        <button
          type="button"
          className="btn ghost sm"
          disabled={from === 0}
          onClick={() => setAt(from - PER_PAGE)}
        >
          Previous
        </button>
        <button
          type="button"
          className="btn ghost sm"
          disabled={last === lines.length}
          onClick={() => setAt(last)}
        >
          Next
        </button>
      </div>
    </>
  )
}
