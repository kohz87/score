package app.score.companion.core.api

import kotlinx.serialization.Serializable

// What Score tells a phone in the pocket (docs/APP-API.md, "The stream").

/** `approval`, `question`, `task`, `chat`, `other`, or something of a newer Score. */
@Serializable
data class About(val what: String, val id: String) { init { id(id) } }

@Serializable
class Notice(
    /** The same thing has the same id, however often it is told. */
    val id: String,
    /** `waits`, `done`, `message`, `told`, or one of a newer Score. */
    val kind: String,
    val title: String,
    /** Null: the person hides details. */
    val text: String?,
    val about: About,
    val quiet: Boolean = false,
    /** One of these can be given at once. */
    val answers: List<String> = emptyList(),
    /** `text` isn't all of it. */
    val cut: Boolean = false,
) { init { id(id); most(answers, 10) } }

/** Everything that waits still. Whatever else the phone has told of that kind is over, wherever it was answered. */
@Serializable
class Standing(val items: List<One>, val quiet: Boolean = false) {
    init { most(items, 1_000) }

    @Serializable
    class One(val id: String, val about: About) { init { id(id) } }
}
