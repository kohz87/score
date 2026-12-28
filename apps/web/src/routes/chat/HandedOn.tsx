import { shownActions, type ExchangeAction } from '@score/contract'
import type { ReactNode } from 'react'
import type { NameOf } from './hand-off-words.ts'
import { ToolCard } from './MessageToolCard.tsx'

/** The tool by which an agent with tools does the same, so both read alike. */
const TOOL: Partial<Record<ExchangeAction['action'], string>> = {
  ...{ ask: 'score_ask', handoff: 'score_handoff', review: 'score_review', reply: 'score_reply' },
  ...{ approve: 'score_approve', send_back: 'score_send_back' },
}

/** What a coding agent said, with the block by which it hands work on as the ordinary line. */
export function HandedOn({
  text,
  streaming,
  over,
  at,
  nameOf,
  children,
}: {
  text: string
  streaming: boolean
  /** Its run didn't end well, so nothing was handed on. */
  over: boolean
  at: string
  nameOf: NameOf
  /** `after`: the words below the block, which are a text of their own. */
  children: (text: string, after: boolean) => ReactNode
}) {
  const { before, actions, after } = shownActions(text, streaming)
  // Until the turn has ended nothing is handed on.
  const status = streaming ? 'running' : over ? 'error' : 'ok'
  const known = actions.every(({ action }) => TOOL[action])
  if (!known) return children(text, false)
  return (
    <>
      {(before || actions.length === 0) && children(before, false)}
      {actions.map(({ action, ...args }, index) => (
        <ToolCard
          key={index}
          part={{
            kind: 'tool',
            tool: TOOL[action]!,
            args: JSON.stringify(args),
            result: null,
            status,
          }}
          at={`${at}/on-${index}`}
          live={streaming}
          nameOf={nameOf}
        />
      ))}
      {after && children(after, true)}
    </>
  )
}
