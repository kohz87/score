import { copyText } from '../../data/clipboard.ts'
import { loadDraft, saveGivenDraft } from '../../routes/chat/composer-model.ts'
import { createDirectChat } from '../direct/direct-queries.ts'
import { apiFetch } from '../../data/api.ts'
import { DirectChatsResponseSchema } from '@score/contract'

export const changeWords = (name: string) => `Change the app "${name}": `

const roomOf = async (agentId: string) =>
  DirectChatsResponseSchema.parse(await apiFetch(`agents/${encodeURIComponent(agentId)}/direct`))
    .room?.id

/**
 * Puts the first words of the request into the draft of the direct chat with the agent. What the person was writing there
 * stays as it is (fixed-bugs-1 #28); then the words go to the clipboard.
 */
export async function draftChange(
  agentId: string,
  name: string,
): Promise<'written' | 'copied' | 'not copied'> {
  const words = changeWords(name)
  const roomId = (await roomOf(agentId)) ?? (await createDirectChat(agentId)).roomId
  if (loadDraft(roomId).trim() === '') {
    saveGivenDraft(roomId, words)
    if (loadDraft(roomId) === words) return 'written'
  } else if (loadDraft(roomId) === words) return 'written'
  return (await copyText(words)) ? 'copied' : 'not copied'
}
