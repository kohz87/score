import type { BoardSummary } from '@score/contract'

/**
 * What "Ask an agent to draw" sends into the agent's Direct chat: an ordinary message. The id is what the agent's tools take; the
 * name is for the person who reads the chat.
 */
export const drawRequest = ({ id, name }: Pick<BoardSummary, 'id' | 'name'>, text: string) =>
  `On the board '${name}' (\`${id}\`): ${text.trim()}`
