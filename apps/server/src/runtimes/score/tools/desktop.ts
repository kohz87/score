import {
  doThere,
  errorWords,
  LOOK_FIRST,
  needsLook,
  PERSON_USED,
  stillSeen,
  TAKEN,
  WAS_USED,
  type DesktopAction,
} from '../../../desks/desktop/actions.ts'
import { DesktopError, type Desktop, type Picture } from '../../../desks/desktop/types.ts'
import { DeskError } from '../../../desks/types.ts'
import type { DeskPart, OnDesk } from '../browser-desks.ts'
import { PICTURE_FOLLOWS } from '../tool-pairs.ts'
import { take } from './allowed.ts'
import { personWait, STOPPED, type PersonWaitParts } from './person-waits.ts'
import type { ToolResult, ToolRunner } from './types.ts'

const NO_ROOM = 'There is no room for this picture.'
const error = (text: string): ToolResult => ({ state: 'error', text })

export interface DesktopToolParts extends PersonWaitParts {
  part: Pick<
    DeskPart,
    'open' | 'operate' | 'done' | 'unready' | 'waitForAgent' | 'personDrives' | 'told'
  >
  /** The session of a run; null when there is no such run. */
  sessionOf(runId: string): string | null
  /** Keeps a picture and gives its id; null when there is no room for it. */
  keepPicture(bytes: Buffer, type: Picture['type']): string | null
  toolText(bytes: Buffer): string
}

/** The Linux desktop on the agent's own screen (decision 263). What went wrong is a sentence for the model. */
export function createDesktopTool(parts: DesktopToolParts): ToolRunner {
  const { part } = parts
  /** Whose last picture of which desktop still holds: one that was started since is another one. */
  const seen = new Map<string, { by: string; desktop: Desktop }>()
  /** The sessions that a person came before, and nothing has told them yet. */
  const used = new Set<string>()
  const waitForPerson = personWait(parts, PERSON_USED, (id, { sessionId }, told) => {
    seen.delete(id)
    if (told) used.delete(sessionId)
  })

  async function act(
    step: OnDesk,
    action: DesktopAction,
    { id, by }: { id: string; by: string },
  ): Promise<() => ToolResult> {
    const { desktop } = step
    const lookFirst = step.personWas && seen.get(id)?.by === by ? PERSON_USED : LOOK_FIRST
    if (step.personWas) {
      seen.delete(id)
      if (!step.told) used.add(by)
    }
    const last = seen.get(id)
    if (needsLook(action.do) && (last?.by !== by || last.desktop !== desktop))
      return () => {
        if (lookFirst === PERSON_USED) used.delete(by)
        return error(lookFirst)
      }
    try {
      const { text, picture } = await doThere(desktop, action, step)
      if (!picture) return () => ({ state: 'ok', text })
      seen.set(id, { by, desktop })
      return () => {
        const mediaId = parts.keepPicture(picture.bytes, picture.type)
        if (mediaId === null) return error(NO_ROOM)
        const said = used.delete(by) ? `${WAS_USED}\n${text}` : text
        return { state: 'ok', text: `${said}\n${PICTURE_FOLLOWS}`, picture: { mediaId } }
      }
    } catch (failed) {
      if (failed instanceof DesktopError && !stillSeen(failed)) seen.delete(id)
      throw failed
    }
  }
  const cleaned = (result: ToolResult): ToolResult => ({
    ...result,
    text: parts.toolText(Buffer.from(result.text)),
  })

  return {
    async run(allowed, signal) {
      const call = take(allowed)
      if (call.tool !== 'desktop') throw new Error('This runner is for the desktop only')
      const { agentId, runId } = allowed
      const sessionId = parts.sessionOf(runId)
      if (sessionId === null) throw new Error('This run has no session')
      const { action } = call
      if (action.do === 'close') {
        seen.delete(agentId)
        used.delete(sessionId)
        await part.done(agentId, signal)
        return { state: 'ok', text: 'The desktop is off.' }
      }
      const user = { agentId, sessionId, runId }
      try {
        if (part.personDrives(agentId)) return await waitForPerson(agentId, user, signal)
        await part.open(agentId, user, signal)
        signal.throwIfAborted()
        const done = await part.operate(agentId, user, signal, (step) =>
          act(step, action, { id: agentId, by: sessionId }),
        )
        if (done === null) return await waitForPerson(agentId, user, signal)
        // Nothing of what a person does there is kept.
        if (!done.whole) {
          seen.delete(agentId)
          used.delete(sessionId)
          part.told(agentId, user)
          return { state: 'unknown', text: TAKEN }
        }
        return cleaned(done.answer())
      } catch (failed) {
        if (signal.aborted) return error(STOPPED)
        if (failed instanceof DesktopError) return cleaned(error(errorWords(failed)))
        if (failed instanceof DeskError) return cleaned(error(failed.message))
        throw failed
      }
    },
  }
}
