import { Component } from 'react'
import { FOLLOW_SLACK } from './follow-end.ts'

type Mark = { find: () => Element | null; top: number }
type Held = { atEnd: true } | { atEnd: false; marks: Mark[] }

const ANSWERS = '[data-request-answers], .score-approval-answers'

/** What the reader looks at: the answers of a card in view, else the first messages in view. */
function marksIn(scroller: Element): Mark[] {
  const view = scroller.getBoundingClientRect()
  const inView = (element: Element) => {
    const box = element.getBoundingClientRect()
    return box.height > 0 && box.bottom > view.top && box.top < view.bottom
  }
  const answers = [...scroller.querySelectorAll(ANSWERS)].filter(inView)
  const messages: Element[] = []
  for (const message of scroller.querySelectorAll('.bold-message')) {
    if (inView(message)) messages.push(message)
    if (messages.length === 4) break
  }
  return [
    // The next request draws answers of its own in the same card: those come to where the pressed ones were.
    ...answers.map((element) => {
      const card = element.closest('article')
      return { find: () => card?.querySelector(ANSWERS) ?? null, element }
    }),
    ...messages.map((element) => ({ find: () => element, element })),
  ].map(({ find, element }) => ({ find, top: element.getBoundingClientRect().top }))
}

/**
 * RT.U1-20: keeps the chat where it stands while a request leaves it, turns into a line or makes room for the next. Someone
 * at the end stays at the end; for everybody else what they look at keeps its place. A class, because only a class is asked
 * right before the page changes. `of`: what is drawn, as text; nothing is measured while it stays the same.
 */
export class ScrollHold extends Component<{ of: string }> {
  override getSnapshotBeforeUpdate(before: { of: string }): Held | null {
    const scroller = document.getElementById('bold-room-stream')
    if (!scroller || before.of === this.props.of) return null
    if (scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < FOLLOW_SLACK)
      return { atEnd: true }
    return { atEnd: false, marks: marksIn(scroller) }
  }

  override componentDidUpdate(_before: { of: string }, _state: unknown, held: Held | null) {
    const scroller = document.getElementById('bold-room-stream')
    if (!scroller || !held) return
    if (held.atEnd) {
      scroller.scrollTop = scroller.scrollHeight
      return
    }
    for (const { find, top } of held.marks) {
      const element = find()
      const box = element && scroller.contains(element) && element.getBoundingClientRect()
      if (!box || box.height === 0) continue
      scroller.scrollTop += box.top - top
      return
    }
  }

  override render() {
    return null
  }
}
