import { Fragment, useState, type ReactNode } from 'react'
import { subagentReport } from '../../components/subagent.ts'
import { diffRows, type DiffRow } from './diff-lines.ts'
import { NamedFile } from './FileLink.tsx'
import { normalizeLanguage, tokenize } from './highlight.ts'
import type { ToolPart } from './message-item-types.ts'
import { StepPicture } from './StepPicture.tsx'
import { StepSources } from './StepSources.tsx'
import { stepVerb } from './step-model.ts'
import { useStepResult } from './use-step-result.ts'

/** Lines shown of a long result before "Show all"; one that is only a little longer is shown whole. */
const FOLD_LINES = 8
const FOLD_SLACK = 2
/** A message holds this many bytes of a result (server: step-results.ts), less a cut character. */
const KEPT_BYTES = 500 - 3

/** The language of a file that was read, by its name; null when the step names no file Score can colour. */
function languageOf(part: ToolPart): string | null {
  if (stepVerb(part.tool) !== 'Read') return null
  return normalizeLanguage(/\.([a-z0-9]+)$/i.exec(part.args?.trim() ?? '')?.[1])
}

function Code({ text, language }: { text: string; language: string }) {
  return tokenize(text, language).map((token, index) =>
    token.type === 'plain' ? (
      token.text
    ) : (
      <span key={index} className={`tok-${token.type}`}>
        {token.text}
      </span>
    ),
  )
}

const SIGN = { add: '+', del: '−', same: ' ' } as const

/** The prototype's change card: line numbers, lines in and lines out. */
function Change({ rows }: { rows: DiffRow[] }) {
  return (
    <div className="chat-diff" role="group" aria-label="Result" tabIndex={0}>
      <div className="chat-diff-lines">
        {rows.map((row, index) =>
          row.kind === 'gap' ? (
            <div key={index} className="chat-diff-gap" aria-label="Lines that did not change">
              ⋯
            </div>
          ) : row.kind === 'note' ? (
            <div key={index} className="chat-diff-note">
              {row.text}
            </div>
          ) : (
            <div key={index} className={`chat-diff-${row.kind}`}>
              <span className="chat-diff-no">{row.n}</span>
              <span className="chat-diff-sign">{SIGN[row.kind]}</span>
              {row.text}
            </div>
          ),
        )}
      </div>
    </div>
  )
}

/** Long output starts folded: its first lines, then "Show all". */
function Folded({ total, children }: { total: number; children: (lines: number) => ReactNode }) {
  const [all, setAll] = useState(false)
  if (total <= FOLD_LINES + FOLD_SLACK) return children(total)
  return (
    <>
      {children(all ? total : FOLD_LINES)}
      <button
        type="button"
        className="chat-step-more"
        aria-expanded={all}
        onClick={() => setAll((open) => !open)}
      >
        {all ? 'Show less' : `Show all (${total} lines)`}
      </button>
    </>
  )
}

/** What a search found: each line begins with the file it stands in. */
function Found({ lines }: { lines: string[] }) {
  return lines.map((line, index) => {
    const place = /^[^\s:]+(?::\d+)?(?=:|\s|$)/.exec(line)?.[0] ?? ''
    return (
      <Fragment key={index}>
        {index > 0 && '\n'}
        {place && <NamedFile text={place}>{place}</NamedFile>}
        {line.slice(place.length)}
      </Fragment>
    )
  })
}

function Result({ part }: { part: ToolPart }) {
  const text = part.subagent ? subagentReport(part.result ?? '') : (part.result ?? '')
  const rows = part.subagent ? null : diffRows(text)
  if (rows)
    return <Folded total={rows.length}>{(count) => <Change rows={rows.slice(0, count)} />}</Folded>
  const lines = text.replace(/\n+$/, '').split('\n')
  const language = languageOf(part)
  const found = stepVerb(part.tool) === 'Search'
  return (
    <Folded total={lines.length}>
      {(count) => {
        const shown = lines.slice(0, count).join('\n')
        return (
          <pre className="chat-tool-body" aria-label="Result">
            {found ? (
              <Found lines={lines.slice(0, count)} />
            ) : language ? (
              <Code text={shown} language={language} />
            ) : (
              shown
            )}
          </pre>
        )
      }}
    </Folded>
  )
}

const FILE_VERBS = new Set(['Read', 'Edit', 'Write'])

/**
 * The inside of an opened step: what was asked in full (the row may cut it), then what came back. The tool's own name
 * is not repeated: the row says in a plain word what was done, and its tooltip has the name.
 */
export function StepDetail({ part, open = true }: { part: ToolPart; open?: boolean }) {
  return part.more === undefined ? (
    <Detail part={part} />
  ) : (
    <WholeDetail part={part} step={part.more} open={open} />
  )
}

/** The message holds the beginning of this result: the rest is read once the step is open. */
function WholeDetail({ part, step, open }: { part: ToolPart; step: number; open: boolean }) {
  const { text, failed } = useStepResult(step, open)
  if (text !== undefined) return <Detail part={{ ...part, result: text }} whole />
  return (
    <Detail
      part={part}
      note={failed ? 'Only the beginning: the rest couldn’t be loaded.' : 'Loading the rest…'}
    />
  )
}

function Detail({
  part,
  whole = false,
  note,
}: {
  part: ToolPart
  /** The result is all that Score keeps; where its middle is left out, it says so itself. */
  whole?: boolean
  note?: string
}) {
  const asked = part.subagent ? null : part.args
  const result = part.result
  if (!asked && !result) return <div className="chat-step-detail">No details were kept.</div>
  const rows = result && !part.subagent ? diffRows(result) : null
  const count = (kind: DiffRow['kind']) => rows!.filter((row) => row.kind === kind).length
  const cut = !whole && result != null && new TextEncoder().encode(result).length >= KEPT_BYTES
  const verb = stepVerb(part.tool)
  return (
    <div className="chat-step-detail">
      {asked && (
        <div className="chat-step-asked">
          <pre
            className={verb === 'Command' ? 'chat-step-command' : undefined}
            aria-label="Arguments"
          >
            {FILE_VERBS.has(verb) ? (
              <NamedFile text={asked} sure>
                {asked}
              </NamedFile>
            ) : (
              asked
            )}
          </pre>
          {rows && (
            <span className="chat-step-count">
              {count('add')} added, {count('del')} removed
            </span>
          )}
        </div>
      )}
      {part.sources && <StepSources sources={part.sources} />}
      {part.image && <StepPicture mediaId={part.image} />}
      {result && <Result part={part} />}
      {(note ?? cut) && (
        <p className="chat-step-cut" role={note ? 'status' : undefined}>
          {note ?? 'Score keeps only the beginning of a long result.'}
        </p>
      )}
    </div>
  )
}
