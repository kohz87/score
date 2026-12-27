import { APP_STEPS_SHOWN, type AppScreenDetail } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'

// The steps of a work as a phone gets them (decision 237): what kind it was, and never what was run, which file it was or what
// stands behind an address. What Watch says of a step has all that in it (`watch-tool-frames.ts`, `tool-views.ts`). Pure.

type Step = AppScreenDetail['steps'][number]
const KIND = { terminal: 'command', editor: 'file', browser: 'browser' } as const
const RowSchema = z.object({
  at: z.iso.datetime(),
  caption: z.string(),
  surface: z.enum(['terminal', 'editor', 'browser']),
})
type Row = z.infer<typeof RowSchema>

/** Before the words of a step that a helper of a coding agent took. */
const HELPER = /^Sub-agent · /
const FILE_DONE = /^(?:Wrote|Edited|Added|Deleted)(?= )/

/** The name of a thing on the page: from the first quote to the end, for a page may have put quotes into it as well. */
const NAMED = /\s*["“„‟”].*$/s
const HAS_ADDRESS = /:\/\/|[?&#][^\s=]*=|\w\.\w\S*[/?#]|\/\S*[?#]|\S:\S*@/
/** One key, or some pressed together. */
const KEY = /^Pressed the key (?:\w+\+)*(?:\w+|\S)$/
/** What stands before an address: a name and a password. */
const LOGIN = /(?<=^|\s|\/)[^\s/@]*:[^\s/@]*@/g

function pageWords(caption: string): string {
  if (KEY.test(caption)) return caption
  const named = NAMED.exec(caption)
  const said = named ? caption.slice(0, named.index) : caption
  // What stands behind an address can be a word that somebody typed, or a key. Nothing after it is told either.
  const [bare = ''] = said.split(/[?#]/)
  const name = named && bare === said && !HAS_ADDRESS.test(named[0]) ? named[0] : ''
  return (bare.replace(LOGIN, '') + name).trim() || 'Used the browser'
}

export function stepWords({ caption, surface }: Omit<Row, 'at'>): string {
  const helper = HELPER.exec(caption)?.[0] ?? ''
  const words = caption.slice(helper.length)
  switch (surface) {
    case 'terminal':
      return helper + (words === 'Ran a script' ? words : 'Ran a command')
    case 'editor':
      return `${helper}${FILE_DONE.exec(words)?.[0] ?? 'Edited'} a file`
    case 'browser':
      return helper + pageWords(words)
  }
}
/** The oldest first. */
export const stepsOf = (sqlite: DatabaseSync, agentId: string, runId: string): Step[] =>
  z
    .array(RowSchema)
    .parse(
      sqlite
        .prepare(
          `SELECT at, caption, surface FROM watch_frames WHERE run_id = ? AND agent_id = ? ORDER BY seq DESC LIMIT ${APP_STEPS_SHOWN}`,
        )
        .all(runId, agentId),
    )
    .map((row) => ({ at: row.at, words: stepWords(row), kind: KIND[row.surface] }))
    .reverse()
