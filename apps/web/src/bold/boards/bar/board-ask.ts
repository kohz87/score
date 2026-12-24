import { newId } from '../../../data/ids.ts'
import { loadDraft, saveDraft } from '../../../routes/chat/composer-model.ts'

// What is typed into the bar of a board and is on its way to an agent (RT.U3-15). It lives outside the page: another board or
// page may be opened while an ask is on its way, and nothing typed is lost by that, by a failure or by another choice.

export interface AskState {
  text: string
  sending: boolean
  problem: string | null
}
/** Gives the ask to the agent; the same key comes again when the same ask is tried again. */
export type Post = (request: string, key: string) => Promise<unknown>

/** What stays in the field when `sent` has arrived: all that was typed since. */
export function leftOf(text: string, sent: string): string {
  if (text.trim() === sent.trim()) return ''
  return text.startsWith(sent) ? text.slice(sent.length).trimStart() : text
}

export class BoardAsk {
  private state: AskState
  private key: { of: string; key: string } | null = null
  private readonly listeners = new Set<() => void>()
  private readonly draft: string

  constructor(boardId: string) {
    this.draft = `board:${boardId}`
    this.state = { text: loadDraft(this.draft), sending: false, problem: null }
  }

  readonly now = () => this.state
  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }

  readonly type = (text: string) => this.set({ text, problem: null })

  /** `requestOf`: the message that is made of the text; `wrong`: what is said when it didn't arrive. True when it did. */
  async send(
    agentId: string,
    requestOf: (text: string) => string,
    post: Post,
    wrong: (error: unknown) => string,
  ): Promise<boolean> {
    const sent = this.state.text
    if (this.state.sending || !sent.trim()) return false
    const request = requestOf(sent)
    const of = JSON.stringify([agentId, request])
    if (this.key?.of !== of) this.key = { of, key: newId() }
    this.set({ sending: true, problem: null })
    try {
      await post(request, this.key.key)
      this.key = null
      this.set({ sending: false, text: leftOf(this.state.text, sent) })
      return true
    } catch (error) {
      this.set({ sending: false, problem: wrong(error) })
      return false
    }
  }

  private set(change: Partial<AskState>) {
    this.state = { ...this.state, ...change }
    if (change.text !== undefined) saveDraft(this.draft, change.text)
    for (const listener of this.listeners) listener()
  }
}

/** The asks of this tab, by board. */
export const asksOfTab = new Map<string, BoardAsk>()

export function askOf(boardId: string): BoardAsk {
  const known = asksOfTab.get(boardId) ?? new BoardAsk(boardId)
  asksOfTab.set(boardId, known)
  return known
}
