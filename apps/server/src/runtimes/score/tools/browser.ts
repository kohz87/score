import { BrowserError, type PageState } from '../../../desks/browser/types.ts'
import { DeskError } from '../../../desks/types.ts'
import {
  deskIdOf,
  type BrowserDesks,
  type DeskPart,
  type DeskStep,
  type DeskUser,
} from '../browser-desks.ts'
import { take } from './allowed.ts'
import { pageAnswer } from './browser-answer.ts'
import { OPEN_FIRST } from './gate-rules.ts'
import { personWait, STOPPED, type PersonWaitParts } from './person-waits.ts'
import type { CheckedCall, ToolResult, ToolRunner } from './types.ts'
import { readWebAddress } from './web-address.ts'

const PERSON_USED = 'A person used this screen in between. Read the page again.'
const WAS_USED =
  'A person used this screen since your last step, so the page may not be as you left it.'
const TAKEN = 'A person took over this screen meanwhile. Read the page again to see how it is now.'
const NO_ROOM = 'There is no room for this picture. Use browser_read instead.'
/** These look at the page anew. */
const FRESH = new Set<BrowserCall['action']['do']>(['open', 'read', 'look'])
const error = (text: string): ToolResult => ({ state: 'error', text })

export interface BrowserToolParts extends PersonWaitParts {
  part: Omit<DeskPart, 'unready' | 'running'>
  desks: BrowserDesks
  /** The session of a run; null when there is no such run. */
  sessionOf(runId: string): string | null
  /** Keeps a picture and gives its id; null when there is no room for it. */
  keepPicture(png: Buffer): string | null
  /** Every word of a page goes through it. */
  toolText(bytes: Buffer): string
}

type BrowserCall = Extract<CheckedCall, { tool: 'browser' }>

/** The browser on the agent's own screen, or the shared one. What went wrong is a sentence for the model. */
export function createBrowserTool(parts: BrowserToolParts): ToolRunner {
  const { part, desks } = parts

  /** The sessions at a desk that a person came before, and nothing has told them yet. */
  const used = new Set<string>()
  const keyAt = (user: DeskUser, id: string) => JSON.stringify([user.sessionId, id])
  const keyOf = (user: DeskUser, desk: BrowserCall['desk']) => keyAt(user, deskIdOf(user, desk))
  const waitForPerson = personWait(parts, PERSON_USED, (id, user, told) => {
    desks.personUsed(id)
    if (told) used.delete(keyAt(user, id))
  })

  /** The answer is made when it is known that the agent had the desk all the time. */
  async function act(
    { browser, signal, personWas, told }: DeskStep,
    { action, desk, site }: BrowserCall,
    user: DeskUser,
  ): Promise<() => ToolResult> {
    if (personWas) {
      desks.personUsed(deskIdOf(user, desk))
      if (!told) used.add(keyOf(user, desk))
      // What it wants to do was meant for the page it knew.
      if (!FRESH.has(action.do))
        return () => {
          used.delete(keyOf(user, desk))
          return error(PERSON_USED)
        }
    }
    const before = browser.state()
    // The gate asked this too. The page can have gone on since.
    if (action.do !== 'open' && !desks.maySee(user, desk, before.site))
      return () => error(OPEN_FIRST)
    const page = (state: PageState, more?: Parameters<typeof pageAnswer>[2]) => (): ToolResult =>
      desks.maySee(user, desk, state.site) ? pageAnswer(before, state, more) : error(OPEN_FIRST)
    const seenNow =
      (state: PageState, more: Parameters<typeof pageAnswer>[2]) => (): ToolResult => {
        const answer = page(state, more)()
        if (answer.state !== 'ok' || !used.delete(keyOf(user, desk))) return answer
        return { ...answer, text: `${WAS_USED}\n${answer.text}` }
      }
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
        return seenNow(reading.state, { reading })
      }
      case 'look': {
        const { state, png } = await browser.look(signal)
        return () => {
          if (!desks.maySee(user, desk, state.site)) return error(OPEN_FIRST)
          const mediaId = parts.keepPicture(png)
          return mediaId === null ? error(NO_ROOM) : seenNow(state, { mediaId })()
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
        used.delete(keyOf(user, call.desk))
        // The shared one belongs to everybody.
        if (call.desk === 'own') await part.done(id, signal)
        return { state: 'ok', text: 'The browser is closed.' }
      }
      try {
        if (part.personDrives(id)) return await waitForPerson(id, user, signal)
        await part.open(id, user, signal)
        signal.throwIfAborted()
        const done = await part.act(id, user, signal, (step) => {
          desks.begins(user, call.desk)
          return act(step, call, user)
        })
        if (done === null) return await waitForPerson(id, user, signal)
        // Nothing of what a person does there is kept: no text, no title, no picture.
        if (!done.whole) {
          desks.personUsed(id)
          used.delete(keyAt(user, id))
          part.told(id, user)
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
