import { ANSWERS } from '../domain/turn-messages.ts'

// Which turns work for what the person wrote in Telegram: those that answer such a message, and all that these handed on.

/** SQL: the turn `turn` (an alias of message_runs) belongs to a message from Telegram. */
export const FROM_TELEGRAM = (turn: string): string =>
  `EXISTS (SELECT 1 FROM telegram_asked a JOIN message_runs first ON ${ANSWERS('first', 'a.message_id')}
     WHERE first.chain_id = ${turn}.chain_id)`
