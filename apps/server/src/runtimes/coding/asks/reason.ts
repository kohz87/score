import { redact } from '../../../redact.ts'
import { escapeUnseen } from '../../score/tools/card.ts'
import type { AskReason, Sender } from './ask-session.ts'
import type { Question } from './question-types.ts'

/** What of a check's own words fits under a card. */
const WORDS_MAX = 500

/**
 * A question that isn't an ordinary one (LW-2): a check or a rule of the project wants a person to look, each time. So no
 * "always" is offered for it, and none given before answers it. A kind nobody knows counts as such a one.
 */
export function withReason(question: Question, why: AskReason | undefined): Question {
  if (!why || why.kind === 'other') return question
  const said = why.words?.replace(/\s+/g, ' ').trim() ?? ''
  // Not Score's words, and not cut or hidden in silence: what can't be shown whole is only said to be there.
  const shown = said !== '' && said.length <= WORDS_MAX && redact(said) === said
  const who =
    why.kind === 'hook'
      ? 'A check of this project asks each time'
      : why.kind === 'rule'
        ? 'A rule of this project asks each time'
        : 'This asks each time'
  const reason = shown
    ? `${who}. It says: ${escapeUnseen(said)}`
    : `${who}${said === '' ? '' : ', with words that Score can’t show here'}.`
  return { ...question, reason: `${question.reason} ${reason}`.trim(), grant: null }
}

/** So much of the name an agent of the program was given fits into a sentence. */
const NAME_MAX = 80
export const nameOf = ({ name }: Sender): string => {
  const line = redact(name.replace(/\s+/g, ' ').trim())
  return `“${escapeUnseen(line.length > NAME_MAX ? `${line.slice(0, NAME_MAX)} …` : line)}”`
}

/** Says under the card which of the program's own agents asks. */
export const withSender = (question: Question, from: Sender | undefined): Question =>
  from
    ? {
        ...question,
        reason: `${question.reason} Asked by its own agent ${nameOf(from)}${from.own ? ', which works in a copy of the project' : ''}.`,
      }
    : question
