import type { Message } from '@score/contract'
import { useState } from 'react'
import { EditQuestion } from './EditQuestion.tsx'
import type { Start } from './edit-model.ts'
import { keepEditing, otherEditOf, startEdit, startInstead } from './edit-store.ts'

/** How tall the message's words are on the screen. */
const wordsHeight = (button: Element) =>
  [...(button.closest('.bold-message')?.querySelectorAll<HTMLElement>('.chat-text') ?? [])].reduce(
    (sum, words) => sum + words.offsetHeight,
    0,
  )

/** Edit under a person's own message. One message is edited at a time: another one that holds text is asked about first. */
export function useEditButton(message: Message, name: string) {
  const [asking, setAsking] = useState<{ height: number; busy: boolean } | null>(null)
  const ask = (answer: Start, height: number) =>
    setAsking(answer === 'open' ? null : { height, busy: answer === 'busy' })
  const button = (
    <button
      type="button"
      className="bold-act"
      data-edit-button
      aria-label={name}
      onClick={(event) => {
        const height = wordsHeight(event.currentTarget)
        ask(startEdit(message, height), height)
      }}
    >
      Edit
    </button>
  )
  const back = () => {
    setAsking(null)
    const other = otherEditOf(message)
    if (!other) return
    keepEditing(other.message.id)
    document.getElementById(`message-${other.message.id}`)?.scrollIntoView?.({ block: 'center' })
  }
  const question = !asking ? null : (
    <EditQuestion
      text={
        asking.busy
          ? 'Your other edit is being sent. Try again when it is done.'
          : 'You are still editing another message. Throw that text away?'
      }
      onEscape={() => setAsking(null)}
    >
      <button type="button" className="btn" onClick={asking.busy ? () => setAsking(null) : back}>
        {asking.busy ? 'OK' : 'Go back to it'}
      </button>
      {!asking.busy && (
        <button
          type="button"
          className="btn"
          onClick={() => {
            ask(startInstead(message, asking.height), asking.height)
          }}
        >
          Throw away and edit this one
        </button>
      )}
    </EditQuestion>
  )
  return { button, question }
}
