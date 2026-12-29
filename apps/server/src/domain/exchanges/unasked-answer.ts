import { shownActions, type MessagePart } from '@score/contract'

/** The words of a reply with an answer to nobody in it, without the block around it. Null: there is none in it. */
function plainAnswer(reply: string): string | null {
  const { before, actions, after } = shownActions(reply, false)
  const [action] = actions
  if (actions.length !== 1 || action?.action !== 'reply') return null
  const around = [before, after].filter(Boolean).join('\n\n')
  const text = action.text.trim()
  return around.includes(text) ? around : [before, text, after].filter(Boolean).join('\n\n')
}

/**
 * A coding agent that answers the person now and then puts its answer into the action by which it would answer another agent,
 * mostly after a goal, where it had to. Nobody asked it, so the action does nothing, and its text is the answer: it is
 * shown as the agent's words. Null: no part holds such an action whole.
 */
export function withPlainAnswer(parts: readonly MessagePart[]): MessagePart[] | null {
  let found = false
  const plain = parts.map((part) => {
    const text = part.kind === 'text' ? plainAnswer(part.text) : null
    if (part.kind !== 'text' || text === null) return part
    found = true
    return { ...part, text }
  })
  return found ? plain : null
}
