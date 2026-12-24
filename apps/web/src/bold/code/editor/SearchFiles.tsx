import type { CodeSearchHit } from '@score/contract'
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { LoadProblem } from '../../../components/LoadProblem.tsx'
import type { SearchWords } from '../code-api.ts'
import { useSearch } from '../code-queries.ts'
import { nameOf, parentOf, unseen, written } from '../code-words.ts'
import type { FolderKey } from '../tabs-model.ts'
import './code-find.css'
import './search-files.css'

/** After the last key. */
const WAIT_MS = 250
/** So much of the line stands before the words, so that they are seen in a narrow column. */
const LEAD = 16
const plural = (count: number, one: string) =>
  `${count.toLocaleString('en-US')} ${one}${count === 1 ? '' : 's'}`

/** Words in all files of the folder: the places by file, and a press opens the file there. */
export function SearchFiles({
  folder,
  words,
  onWords,
  asked,
  onOpen,
}: {
  folder: FolderKey
  words: SearchWords
  onWords: (words: SearchWords) => void
  /** Another number: the field is wanted. */
  asked: number
  onOpen: (path: string, hit: CodeSearchHit) => void
}) {
  const field = useRef<HTMLInputElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const [settled, setSettled] = useState(words.text)
  useEffect(() => {
    field.current?.focus()
    field.current?.select()
  }, [asked])
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(words.text), WAIT_MS)
    return () => window.clearTimeout(timer)
  }, [words.text])
  // While one types on nothing is asked, and what was asked before ends.
  const waits = settled !== words.text
  const search = useSearch(folder, waits ? { ...words, text: '' } : words)
  const { data, isFetching } = search
  const count = data?.files.reduce((sum, { hits }) => sum + hits.length, 0) ?? 0
  const state =
    words.text === ''
      ? ''
      : !data
        ? search.isError
          ? ''
          : 'Searching…'
        : count === 0
          ? waits || isFetching
            ? 'Searching…'
            : 'Nothing found.'
          : `${plural(count, 'hit')} in ${plural(data.files.length, 'file')}`

  function onKeyDown(event: KeyboardEvent) {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Enter' && event.target === field.current) {
      event.preventDefault()
      if (waits) setSettled(words.text)
      else if (words.text !== '') void search.refetch()
      return
    }
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key]
    if (step === undefined) return
    const rows = [...(box.current?.querySelectorAll<HTMLElement>('.code-hit') ?? [])]
    const at = rows.indexOf(event.target as HTMLElement) + step
    if (rows.length === 0) return
    event.preventDefault()
    if (at < 0) field.current?.focus()
    else rows[Math.min(at, rows.length - 1)]!.focus()
  }
  const toggle = (what: 'matchCase' | 'wholeWord', label: string, sign: string) => (
    <button
      type="button"
      className={`code-find-button code-find-toggle${what === 'wholeWord' ? ' code-find-word' : ''}`}
      aria-pressed={words[what]}
      aria-label={label}
      title={label}
      onClick={() => onWords({ ...words, [what]: !words[what] })}
    >
      {sign}
    </button>
  )
  return (
    <div ref={box} className="code-search" role="search" onKeyDown={onKeyDown}>
      <input
        ref={field}
        className="field code-search-field"
        aria-label="Search in all files"
        placeholder="Search in all files"
        {...{ autoComplete: 'off', spellCheck: false, autoCapitalize: 'off', maxLength: 200 }}
        value={words.text}
        onChange={(event) => onWords({ ...words, text: event.target.value })}
      />
      <div className="code-search-how">
        {toggle('matchCase', 'Match case', 'Aa')}
        {toggle('wholeWord', 'Whole word', 'ab')}
        <span className="code-quiet" role="status">
          {state}
        </span>
      </div>
      {search.isError && !data && (
        <LoadProblem
          className="code-note"
          error={search.error}
          what="the files of this folder"
          onRetry={() => void search.refetch()}
        />
      )}
      {words.text !== '' && data?.cut && <p className="code-search-note">{data.cut}</p>}
      {state === 'Nothing found.' && (
        <p className="code-search-note">
          Not searched: what Git ignores, files that may hold keys, and files over 1 MB.
        </p>
      )}
      {words.text !== '' && count > 0 && (
        <div className="code-hits" data-waits={waits || isFetching || undefined}>
          {data!.files.map(({ path, hits }) => (
            <section key={path} aria-label={written(path)}>
              <h3 title={written(path)}>
                <span className="code-ell">{written(nameOf(path))}</span>
                <span className="code-quiet code-ell">{written(parentOf(path))}</span>
              </h3>
              {hits.map((hit) => (
                <button
                  key={`${hit.line}:${hit.column}`}
                  type="button"
                  className="code-hit"
                  title={unseen(hit.before + hit.match + hit.after).trim()}
                  onClick={() => onOpen(path, hit)}
                >
                  <span className="code-hit-line">
                    <span className="sr-only">Line </span>
                    {hit.line}
                  </span>
                  <span className="code-ell">
                    {lead(hit.before)}
                    <mark>{unseen(hit.match)}</mark>
                    {unseen(hit.after)}
                  </span>
                </button>
              ))}
            </section>
          ))}
        </div>
      )}
    </div>
  )
}

function lead(before: string): string {
  const text = unseen(before.trimStart())
  return text.length > LEAD ? `…${[...text].slice(-LEAD).join('')}` : text
}
