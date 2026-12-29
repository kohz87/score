import { createHash } from 'node:crypto'
import type { Room } from '@score/contract'
import { HttpError } from '../errors.ts'
import { COMMANDS, parseMessage, type ParsedCommand } from './parse.ts'

export function routeMessage(
  text: string,
  to: string[],
  room: Pick<Room, 'leadAgentId' | 'role'>,
  agents: string[],
  /** Who takes a message without a name in a room that has no lead: somebody at work in it. */
  atWork: string | null = null,
  /** Who is in the room. Only they get a turn (decision 233). */
  here: readonly string[] = agents,
  /** A goal is at work in the chat: it reads what the person writes, whoever they name, so nobody has to be there for it. */
  toGoal = false,
) {
  const parsed = parseMessage(text, agents)
  const command = parsed.command
  if (command?.kind === 'invalid')
    throw new HttpError(400, 'bad_request', command.error, {
      error: command.error,
      usage: command.usage,
    })
  if (command && ['remember', 'skill'].includes(command.kind))
    throw new HttpError(501, 'not_implemented', 'That command isn’t available yet.', {
      usage: COMMANDS.find((item) => item.name === command.kind)!.usage,
    })
  if (command?.kind === 'assign' || command?.kind === 'routine')
    return { parsed, routedTo: [], outside: [], named: false, input: text, model: undefined }
  const input = command?.kind === 'model' ? command.message : text
  const mentions =
    command?.kind === 'model' ? parseMessage(input, agents).mentions : parsed.mentions
  const called = [...new Set([...to, ...mentions])]
  const outside = called.filter((id) => !here.includes(id))
  const routedTo = called.filter((id) => here.includes(id))
  const named = routedTo.length > 0
  if (toGoal && command === null)
    return { parsed, routedTo: [], outside: [], named, input, model: undefined }
  // The lead's, also while others work (RT.U3-17).
  const taker = [room.leadAgentId, atWork].find(
    (id) => id != null && agents.includes(id) && here.includes(id),
  )
  // A one-to-one has one agent to speak to: a name in it is somebody they speak of. In a room with others a message for
  // somebody who isn't there is for nobody else.
  if (!named && taker && (!outside.length || room.role === 'direct')) routedTo.push(taker)
  if (!routedTo.length && outside.length)
    return { parsed, routedTo, outside, named, input, model: modelOf(command) }
  if (!routedTo.length && room.role === 'team')
    throw new HttpError(
      409,
      'no_lead',
      'This team has no lead yet. Pick one in the room’s ⋯ menu › Team lead…, or address an agent with @name.',
    )
  if (!routedTo.length)
    throw new HttpError(400, 'no_recipient', 'This room has no agent to receive messages.')
  return {
    ...{ parsed, routedTo, outside, named, input },
    model: modelOf(command),
  }
}
const modelOf = (command: ParsedCommand | null): string | undefined =>
  command?.kind === 'model' ? command.model : undefined

/** Whom a reply hands the work to: each agent it mentions, once. No number of hand-offs ends the talk (decision 197). */
export const handoffTargets = (from: string, mentions: readonly string[]): string[] =>
  [...new Set(mentions)].filter((to) => to !== from)

/** `retry` makes a further turn for the same message and agent (PLAN 5.24); without it the id is the original turn's. */
export function messageTurnId(messageId: string, agentId: string, retry?: string): string {
  return `room-turn:${createHash('sha256')
    .update(
      JSON.stringify(retry === undefined ? [messageId, agentId] : [messageId, agentId, retry]),
    )
    .digest('hex')}`
}

export function modelCommand(model: string | undefined): { kind: 'model'; model: string } | null {
  return model ? { kind: 'model', model } : null
}
