import { BrowserError, type PageState } from '../../../desks/browser/types.ts'
import { DeskError } from '../../../desks/types.ts'
import {
  deskIdOf,
  type BrowserDesks,
  type DeskPart,
  type DeskStep,
  type DeskUser,
} from '../browser-desks.ts'
import type { WaitHooks } from '../turn-tools.ts'
import type { Clock } from '../types.ts'
import { take } from './allowed.ts'
import { pageAnswer } from './browser-answer.ts'
import { OPEN_FIRST } from './gate-rules.ts'
import { LostPlace } from './lost-place.ts'
import type { CheckedCall, ToolResult, ToolRunner } from './types.ts'
import { readWebAddress } from './web-address.ts'

/** A person has the desk for 30 minutes at most (3.17.0). */
export const PERSON_WAIT_MS = 35 * 60_000
const PERSON_USED = 'A person used this screen in between. Read the page again.'
const STILL_USED = 'A person is still using this screen. Go on without it, or try again later.'
const TAKEN = 'A person took over this screen meanwhile. Read the page again to see how it is now.'
const NO_ROOM = 'There is no room for this picture. Use browser_read instead.'
const STOPPED = 'Stopped.'
/** These look at the page anew. */
const FRESH = new Set<BrowserCall['action']['do']>(['open', 'read', 'look'])
const error = (text: string): ToolResult => ({ state: 'error', text })

export interface BrowserToolParts extends WaitHooks {
  part: Omit<DeskPart, 'unready' | 'running'>
  desks: BrowserDesks
  /** The session of a run; null when there is no such run. */
  sessionOf(runId: string): string | null
  /** Keeps a picture and gives its id; null when there is no room for it. */
  keepPicture(png: Buffer): string | null
  /** Every word of a page goes through it. */
  toolText(bytes: Buffer): string
  clock: Pick<Clock, 'sleep'>
}

type BrowserCall = Extract<CheckedCall, { tool: 'browser' }>

/** The browser on the agent's own screen, or the shared one. What went wrong is a sentence for the model. */
export function createBrowserTool(parts: BrowserToolParts): ToolRunner {
  const { part, desks } = parts

  /** The turn gives its place back meanwhile, as for a card. */
  async function waitForPerson(
    id: string,
    runId: string,
    signal: AbortSignal,
  ): Promise<ToolResult> {
    const over = new AbortController()
    parts.paused(runId)
    try {
      await Promise.race([
        part.waitForAgent(id, AbortSignal.any([signal, over.signal])),
        parts.clock.sleep(PERSON_WAIT_MS, AbortSignal.any([signal, over.signal])),
      ])
    } catch {
      // Whatever ended the wait: the look at who drives, below, decides.
    } finally {
      over.abort()
    }
    if (signal.aborted) return error(STOPPED)
    try {
      await parts.resume(runId, signal)
    } catch (failed) {
      if (signal.aborted) return error(STOPPED)
      throw new LostPlace(failed)
    }
    desks.personUsed(id)
    return error(part.personDrives(id) ? STILL_USED : PERSON_USED)
  }

  /** The answer is made when it is known that the agent had the desk all the time. */
  async function act(
    { browser, signal, personWas }: DeskStep,
    { action, desk, site }: BrowserCall,
    user: DeskUser,
  ): Promise<() => ToolResult> {
    if (personWas) {
      desks.personUsed(deskIdOf(user, desk))
      // What it wants to do was meant for the page it knew.
      if (!FRESH.has(action.do)) return () => error(PERSON_USED)
    }
    const before = browser.state()
    // The gate asked this too. The page can have gone on since.
    if (action.do !== 'open' && !desks.maySee(user, desk, before.site))
      return () => error(OPEN_FIRST)
    const page = (state: PageState, more?: Parameters<typeof pageAnswer>[2]) => (): ToolResult =>
      desks.maySee(user, desk, state.site) ? pageAnswer(before, state, more) : error(OPEN_FIRST)
    switch (action.do) {
      case 'open': {
        const address = readWebAddress(action.url)
        if (!address) return () => error("This isn't a web address Score can open.")
        // What the page before said is not for this session.
        browser.forget()
        desks.opens(user, desk, site)
        return page(await browser.open(address.href, signal), { opened: true })
      }
      case 'read': {
        const reading = await browser.read(signal)
        if (desks.maySee(user, desk, reading.state.site)) desks.read(user, desk, reading)
        return page(reading.state, { reading })
      }
      case 'look': {
        const { state, png } = await browser.look(signal)
        return () => {
          if (!desks.maySee(user, desk, state.site)) return error(OPEN_FIRST)
          const mediaId = parts.keepPicture(png)
          return mediaId === null ? error(NO_ROOM) : page(state, { mediaId })()
        }
      }
      case 'click':
      case 'type':
        return page(await browser.act(action, { site, target: action.target }, signal))
      case 'key':
        return page(await browser.act(action, { site, target: '' }, signal))
      case 'back':
        return page(await browser.back(signal))
      case 'scroll':
        return page(await browser.scroll(action.by, signal))
      case 'close':
        throw new Error('Closing needs no page')
    }
  }

  const cleaned = (result: ToolResult): ToolResult => ({
    ...result,
    text: parts.toolText(Buffer.from(result.text)),
    ...(result.page && {
      page: {
        address: parts.toolText(Buffer.from(result.page.address)),
        title: parts.toolText(Buffer.from(result.page.title)),
      },
    }),
  })

  return {
    async run(allowed, signal) {
      const call = take(allowed)
      if (call.tool !== 'browser') throw new Error('This runner is for the browser only')
      const { agentId, runId } = allowed
      const sessionId = parts.sessionOf(runId)
      if (sessionId === null) throw new Error('This run has no session')
      const user = { agentId, sessionId, runId }
      const id = deskIdOf(user, call.desk)
      if (call.action.do === 'close') {
        desks.closes(user, call.desk)
        // The shared one belongs to everybody.
        if (call.desk === 'own') await part.done(id, signal)
        return { state: 'ok', text: 'The browser is closed.' }
      }
      try {
        if (part.personDrives(id)) return await waitForPerson(id, runId, signal)
        await part.open(id, user, signal)
        signal.throwIfAborted()
        const done = await part.act(id, user, signal, (step) => {
          desks.begins(user, call.desk)
          return act(step, call, user)
        })
        if (done === null) return await waitForPerson(id, runId, signal)
        // Nothing of what a person does there is kept: no text, no title, no picture.
        if (!done.whole) {
          desks.personUsed(id)
          return { state: 'unknown', text: TAKEN }
        }
        return cleaned(done.answer())
      } catch (failed) {
        if (signal.aborted) return error(STOPPED)
        if (failed instanceof BrowserError || failed instanceof DeskError)
          return cleaned(error(failed.message))
        throw failed
      }
    },
  }
}
