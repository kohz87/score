import { UNCHECKED, type AskAnswer, type Sender } from './ask-session.ts'
import { nameOf } from './reason.ts'
import type { Seen } from './store.ts'

// What a program reads when its question wasn't allowed, or was answered later (RT.CC-11).

export const deny = (message: string): AskAnswer => ({ behavior: 'deny', message })
export const STOPPED = 'This turn was stopped, so this wasn’t allowed.'
export const SAID: Record<Exclude<Seen, 'yes'>, string> = {
  no: "The person didn't allow this.",
  expired: "Nobody answered in time, so this wasn't allowed.",
  changed: "The agent's settings changed, so this wasn't allowed.",
  stopped: STOPPED,
  pending: UNCHECKED,
}
export const CHANGED =
  'What this would do has changed since the person was asked, like the file it runs, so it wasn’t allowed. Ask again.'
export const NO_TIME =
  'This turn has waited for the person as long as it may, so nobody was asked. Say in your reply what is left to do.'
export const NOT_NOW =
  'Nobody has answered yet, so not now. Go on with other work that doesn’t need this. The question stays open, and you are told of the answer. Don’t look for another way to do it.'
/** The same for one of the program's own agents: Score can't write to it. */
export const NOT_NOW_OWN =
  'Nobody has answered yet, so not now. Go on with other work that doesn’t need this. The question stays open, and the agent that started you is told of the answer. Say in your answer what is left. Don’t look for another way to do it.'
const GONE = 'What you asked before can’t be allowed any more. Ask again if you still need it:'
const ANSWERED: Record<Exclude<Seen, 'pending'>, string> = {
  yes: 'The person has now allowed what you asked before. If you still need it, do exactly the same again, and it runs:',
  no: 'The person said no to what you asked before. Don’t do it, and don’t look for another way:',
  ...{ expired: GONE, changed: GONE, stopped: GONE },
}
/** Whose question it was: the turn itself hears the answer, and only it can reach its own agents. */
export const toldTo = (from: Sender | undefined, seen: Exclude<Seen, 'pending'>): string =>
  from
    ? `This is about a question of your own agent ${nameOf(from)} (${from.id}), not about one of yours. It works in ${from.folder}, and the answer is only for that folder. Pass it on to that agent. ${ANSWERED[seen]}`
    : ANSWERED[seen]
