// Which turns work for what the person wrote in Telegram: those that answer such a message, and all that these handed on. A
// turn answers a message as its parent or as one of several (`turn_messages`). Each way is asked by itself, from the few
// messages to their turns (`CROSS JOIN` keeps that order): else SQLite reads every turn there is, after every change (U5-2j).

/** SQL: the turns that answer a message from Telegram, with when that was asked. */
export const FIRST_TURNS = `
  SELECT r.chain_id, r.turn_id, a.at FROM telegram_asked a
    CROSS JOIN message_runs r ON r.parent_message_id = a.message_id AND r.room_id = a.room_id
  UNION SELECT r.chain_id, r.turn_id, a.at FROM telegram_asked a
    CROSS JOIN turn_messages g ON g.message_id = a.message_id
    CROSS JOIN message_runs r ON r.turn_id = g.turn_id AND r.room_id = a.room_id`

/** SQL: the turn `turn` (an alias of message_runs) belongs to a message from Telegram that came after `since`. */
export const FROM_TELEGRAM = (turn: string, since = "''"): string =>
  `EXISTS (SELECT 1 FROM message_runs f WHERE f.chain_id = ${turn}.chain_id AND (
     EXISTS (SELECT 1 FROM telegram_asked a WHERE a.message_id = f.parent_message_id AND a.at > ${since})
     OR EXISTS (SELECT 1 FROM turn_messages g JOIN telegram_asked a ON a.message_id = g.message_id
       WHERE g.turn_id = f.turn_id AND a.at > ${since})))`
