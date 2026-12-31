import type { AgentMemory, MemoryNote, MemoryReads } from '@score/contract'
import { useId } from 'react'
import { knowledgeFailure } from '../knowledge-queries.ts'
import type { Reader } from './memory-places.ts'
import { useKept, useMemoryFolderActions } from './memory-queries.ts'

const PROBLEM: Record<NonNullable<MemoryNote['problem']>, (name: string) => string> = {
  key: (name) => `It looks like it holds a key or password, so ${name} doesn’t get it.`,
  large: (name) => `It is too long, so ${name} doesn’t get it.`,
  unreadable: (name) => `Its first lines can’t be read, so ${name} doesn’t get it.`,
  no_room: (name) =>
    `There is no room for it in every chat, so ${name} doesn’t get it. Shorten or forget something, or choose “When it is needed”.`,
  unlisted: (name) =>
    `The list of ${name}’s notes is full, so it doesn’t get this name. It can find the note by searching.`,
}

/** In Properties, in the place of "Agents may": when the agent reads the note, and who sees it. */
export function MemoryRows({
  path,
  reader,
  memory,
}: {
  path: string
  reader: Reader | null
  memory: AgentMemory | undefined
}) {
  const id = useId()
  const { setReads } = useMemoryFolderActions()
  const note = memory?.notes.find((item) => item.path === path)
  return (
    <>
      {reader && note && memory?.kept !== 'outside' && (
        <div className="kn-prop">
          <label htmlFor={id}>{reader.name} reads it</label>
          <div>
            <select
              id={id}
              value={setReads.isPending ? setReads.variables.reads : note.reads}
              disabled={setReads.isPending}
              onChange={(event) =>
                setReads.mutate({ path, reads: event.target.value as MemoryReads })
              }
            >
              <option value="always">In every chat</option>
              <option value="needed">When it is needed</option>
            </select>
            {setReads.isError && (
              <p role="alert">{knowledgeFailure(setReads.error, 'change that')}</p>
            )}
            {note.problem && <p role="status">{PROBLEM[note.problem](reader.name)}</p>}
          </div>
        </div>
      )}
      <div className="kn-prop">
        <span className="kn-prop-name">Seen by</span>
        <span>{reader ? `You and ${reader.name}` : 'Only you'}</span>
      </div>
    </>
  )
}

/** Under "Changed": the chat it was first written in, and what a program keeps for itself. */
export function MemoryOrigin({
  path,
  reader,
  memory,
}: {
  path: string
  reader: Reader | null
  memory: AgentMemory | undefined
}) {
  const chat = memory?.notes.find((item) => item.path === path)?.chat
  const kept = useKept(path)
  return (
    <>
      {chat && (
        <div className="kn-prop">
          <span className="kn-prop-name">From chat</span>
          <span>{chat.name}</span>
        </div>
      )}
      {kept.data?.tracked && (
        <p className="kn-muted">
          This note was in your Git before. It stays there, and Git keeps its changes too.
        </p>
      )}
      {reader && memory?.kept === 'program' && (
        <p className="kn-muted">
          Score gives {reader.name} the notes for every chat when a chat starts, and {reader.name}{' '}
          can add lines here. What the program keeps for itself stays there.
        </p>
      )}
    </>
  )
}
