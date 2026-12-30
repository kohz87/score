import { LOOK_FIRST, PERSON_USED, TAKEN, WAS_USED, doThere, needsLook, openThere, stepWords, stillSeen, type DesktopAction } from '../../../desks/desktop/actions.ts' // prettier-ignore
import { DesktopError, SCREEN, type Desktop } from '../../../desks/desktop/types.ts'
import type { OnDesk } from '../../score/browser-desks.ts'
import { DESKTOP_TOOLS, type AppCall } from './desktop-tools.ts'
import { failed, holdScreen, pictured, type Done, type HeldDeps } from './held-screen.ts'
import { NO_MORE, PICTURES_A_TURN } from './page-tools.ts'
import { addressIn } from './screen-turn.ts'
import type { ScreenPicture, ScreenTurn } from './types.ts'

// The Linux desktop of one turn of a coding agent (decision 263). It sees the app of its goal as a browser of its own would: started
// by Score from the goal's copy, and reached through Score alone. The other programs there have no network and none of its files.

type Call = DesktopAction | AppCall

const APP_FIRST = 'Open the app first, so that Score knows which page this is about.'
const NOT_THERE = 'That isn’t a path in the app. Give one such as /orders.'

export function createDesktopTurn(
  deps: HeldDeps & {
    /** Opens a page in Chrome there: the program and its switches. */
    chrome(this: void, address: string): { program: string; args: string[] }
  },
): ScreenTurn {
  const { user } = deps
  let site: string | null = null
  /** The page of the app that was opened last. */
  let page: string | null = null
  let pictures = 0
  /** The desktop whose last picture still holds. Another one was started since when it isn't this. */
  let seen: Desktop | null = null
  /** A person had it, and nothing has said so yet. */
  let used = false
  /** Why it must look first. */
  let lookFirst = LOOK_FIRST

  const forget = (told: boolean) => {
    seen = null
    used = !told
  }
  const mustLook = () => {
    if (lookFirst === PERSON_USED) used = false
    return failed(lookFirst)
  }
  async function work(step: OnDesk, call: Exclude<Call, { do: 'wait' }>): Promise<Done> {
    const { desktop } = step
    lookFirst = step.personWas && seen !== null ? PERSON_USED : LOOK_FIRST
    if (step.personWas) forget(step.told)
    try {
      return await act(step, call)
    } catch (error) {
      if (error instanceof DesktopError && !stillSeen(error) && seen === desktop) seen = null
      throw error
    }
  }

  async function act(step: OnDesk, call: Exclude<Call, { do: 'wait' }>): Promise<Done> {
    const { desktop } = step
    const wasSeen = seen === desktop
    const kept =
      (caption: string, text: string, picture?: ScreenPicture): Done =>
      async () => {
        await deps.step(caption, null, picture)
        return picture ? pictured(text, picture) : { text }
      }
    const photo = async (): Promise<ScreenPicture | string> => {
      if (pictures >= PICTURES_A_TURN) return NO_MORE
      pictures += 1
      return desktop.look(step)
    }
    switch (call.do) {
      case 'open_app': {
        const address = addressIn(site!, call.path)
        if (address === null) return () => failed(NOT_THERE)
        await openThere(desktop, deps.chrome(address), step)
        page = URL.parse(address)!.pathname
        return kept(`Opens ${page}`, 'Chrome opens the page. Look to see it.')
      }
      case 'report': {
        if (page === null) return () => failed(APP_FIRST)
        if (!wasSeen) return mustLook
        const picture = await photo()
        if (typeof picture === 'string') return () => failed(picture)
        const { title, severity, steps, should_be: shouldBe } = call
        const finding = { title, severity, steps, shouldBe, page, ...SCREEN }
        return async () => {
          const number = await deps.findings.add(finding, picture)
          if (typeof number === 'string') return failed(number)
          await deps.step(`Notes: ${title}`, null, picture)
          return pictured(`Noted as number ${number}, with a picture of the desktop.`, picture)
        }
      }
      case 'seen_again': {
        if (page === null) return () => failed(APP_FIRST)
        if (!wasSeen) return mustLook
        const picture = await photo()
        if (typeof picture === 'string') return () => failed(picture)
        const look = { number: call.finding, fixed: call.fixed, page, width: SCREEN.width }
        return async () => {
          const why = await deps.findings.again(look, picture)
          if (why !== null) return failed(why)
          await deps.step(`Looks at number ${call.finding} again`, null, picture)
          const how = call.fixed ? 'right now' : 'still wrong'
          return pictured(`Noted: number ${call.finding} is ${how}.`, picture)
        }
      }
      default: {
        if (needsLook(call.do) && !wasSeen) return mustLook
        if (call.do === 'look' && ++pictures > PICTURES_A_TURN) return () => failed(NO_MORE)
        const { text, picture } = await doThere(desktop, call, step)
        if (!picture) return kept(stepWords(call), text)
        seen = desktop
        return () => {
          const said = used ? `${WAS_USED}\n${text}` : text
          used = false
          return kept(stepWords(call), said, picture)()
        }
      }
    }
  }

  return holdScreen<Call, OnDesk>(deps, {
    tools: DESKTOP_TOOLS,
    starts: (call) =>
      call.do === 'open_app' ? { fresh: call.fresh, newData: call.new_data } : null,
    lent: (way) => void (site = way),
    refused: () => null,
    mayOpen: () => true,
    act: (signal, done) => deps.part.operate(user.agentId, user, signal, done),
    work: (step, call) => work(step, call as Exclude<Call, { do: 'wait' }>),
    forget,
    beside(call, signal) {
      if (call.do !== 'wait') return null
      return deps.clock
        .sleep(call.seconds * 1000, signal)
        .then(() => ({ text: 'You waited. Look at the desktop to go on.' }))
    },
    words: { used: PERSON_USED, taken: TAKEN },
  })
}
