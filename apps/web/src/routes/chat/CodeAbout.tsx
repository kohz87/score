import type { CodeAboutPart } from '@score/contract'
import { written } from '../../bold/code/code-words.ts'
import './code-about.css'

export const linesWords = ({ from, to }: { from: number; to: number }) =>
  from === to ? `line ${from}` : `lines ${from}–${to}`

/** What went along with a message that was written in Code (RT.U4-13): folder, file and lines by name. */
export function CodeAbout({ part }: { part: CodeAboutPart }) {
  const { name, path, lines } = part
  return (
    <p className="chat-code-about" title={path === null ? undefined : written(path)}>
      <span className="chat-sr-only">Sent along:</span>
      <span>{written(name)}/</span>
      {path !== null && <span>{written(path.split('/').at(-1)!)}</span>}
      {lines && <span>{linesWords(lines)}</span>}
    </p>
  )
}
