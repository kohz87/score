import type { AgentSummary, BoardItem, Room } from '@score/contract'
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { ApiError } from '../../../data/api.ts'
import { sendsOnKey } from '../../../data/send-key.ts'
import { SendArrow } from '../../../routes/chat/SendArrow.tsx'
import { sendFailure } from '../../../routes/chat/send-failure.ts'
import { useGrowingText } from '../../../routes/chat/use-growing-text.ts'
import { agentDisplayName } from '../../bold-agents.ts'
import { ChevronIcon } from '../../BoldIcons.tsx'
import { aboutCards, drawRequest } from '../draw-request.ts'
import { askOf } from './board-ask.ts'
import { chatWith, useBoardChatActs } from './board-chats.ts'
import { BoardModelMenu } from './BoardModelMenu.tsx'
import '../../../routes/chat/chat-composer.css'
import '../../room/bold-room-composer.css'

/** The field of the bar with what stands under it, in the look of the message box of Chats. */
export function AskField({
  board,
  chosen,
  agent,
  chats,
  say,
  focusFirst,
  agentMenu,
  onAsked,
  onLeave,
  onFold,
}: {
  board: { id: string; name: string }
  chosen: readonly BoardItem[]
  agent: AgentSummary
  chats: readonly Room[]
  say: (words: string) => void
  focusFirst: boolean
  agentMenu: ReactNode
  onAsked: () => void
  onLeave: () => void
  onFold: () => void
}) {
  const field = useRef<HTMLTextAreaElement>(null)
  const draft = askOf(board.id)
  const { text, sending, problem } = useSyncExternalStore(draft.subscribe, draft.now)
  const acts = useBoardChatActs(board.id, chats, say)
  const name = agentDisplayName(agent)
  useGrowingText(field, text)
  useEffect(() => {
    if (focusFirst) field.current?.focus({ preventScroll: true })
  }, [focusFirst])

  /** The choice the person took the chip away from; another choice brings it back. */
  const [without, setWithout] = useState('')
  const choice = chosen.map(({ id }) => id).join(' ')
  const about = choice !== without ? chosen : []
  const aboutWords =
    about.length === 1 ? 'About the chosen card' : `About the ${about.length} chosen cards`

  function ask() {
    void draft
      .send(
        agent.id,
        (words) => drawRequest(board, words) + aboutCards(about),
        // The board's name and its cards aren't the person's words.
        (request, key) =>
          acts.ask(agent.id, request, key, drawRequest(board, '') + aboutCards(about)),
        (error) =>
          error instanceof ApiError && error.status >= 400 && error.status < 500
            ? sendFailure(error, { pickLead: false, reopen: undefined }).text
            : `Couldn’t ask ${name}. Try again.`,
      )
      .then((arrived) => arrived && onAsked())
  }

  return (
    <form
      className="chat-composer-box chat-composer-box--room board-bar-box"
      onSubmit={(event) => {
        event.preventDefault()
        ask()
      }}
    >
      <textarea
        ref={field}
        rows={1}
        aria-label="What to draw"
        placeholder={`Ask ${name} to draw…`}
        value={text}
        onChange={(event) => draft.type(event.target.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return
          if (event.key === 'Escape') {
            event.preventDefault()
            onLeave()
          } else if (sendsOnKey(event)) {
            event.preventDefault()
            ask()
          }
        }}
      />
      {problem !== null && (
        <p className="board-bar-problem" role="alert">
          {problem}
        </p>
      )}
      <div className="board-bar-row">
        {agentMenu}
        <BoardModelMenu
          key={agent.id}
          roomId={chatWith(chats, agent.id)?.id ?? null}
          agent={agent}
          runModel={acts.runModel}
          runEffort={acts.runEffort}
        />
        {about.length > 0 && (
          <span className="board-bar-about">
            <span className="board-bar-name">{aboutWords}</span>
            <button
              type="button"
              className="board-bar-icon"
              aria-label="Not about the chosen cards"
              onClick={() => {
                setWithout(choice)
                field.current?.focus({ preventScroll: true })
              }}
            >
              ×
            </button>
          </span>
        )}
      </div>
      <span className="chat-send-group board-bar-end">
        <button
          type="button"
          className="board-bar-icon"
          aria-expanded
          aria-label="Fold the bar"
          title="Fold"
          onClick={onFold}
        >
          <ChevronIcon size={18} />
        </button>
        <button type="submit" className="chat-send" disabled={sending || !text.trim()}>
          <SendArrow label={`Ask ${name}`} />
        </button>
      </span>
    </form>
  )
}
