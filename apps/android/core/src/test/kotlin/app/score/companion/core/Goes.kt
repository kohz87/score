package app.score.companion.core

import app.score.companion.core.api.ScoreApi
import app.score.companion.core.net.Told
import app.score.companion.core.talk.Letter
import app.score.companion.core.talk.Note
import app.score.companion.core.talk.Outbox

/** Both ways in turn, as long as one of them has something the other made ready. What was in the way last. */
suspend fun Outbox.goes(api: ScoreApi, arrived: (Letter, String) -> Unit = { _, _ -> }): Told.Trouble? {
    while (true) {
        val trouble = sending.bring(api)
        val other = sending.send(api, arrived = arrived)
        if (trouble != null || other != null || (!sending.hasToBring && !sending.hasToSend)) return other ?: trouble
    }
}

fun back(letter: Letter) = Note(letter.chatId, letter.topicId, letter.text, letter.files)
