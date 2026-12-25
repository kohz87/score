package app.score.companion

import app.score.companion.core.api.Agent
import app.score.companion.core.api.Approval
import app.score.companion.core.api.Chat
import app.score.companion.core.api.Device
import app.score.companion.core.api.Home
import app.score.companion.core.api.Message
import app.score.companion.core.api.PhoneSettings
import app.score.companion.core.api.Question
import app.score.companion.core.api.StepsPart
import app.score.companion.core.api.Task
import app.score.companion.core.api.TextPart
import app.score.companion.core.net.Place
import app.score.companion.model.Connection
import app.score.companion.model.Inside
import app.score.companion.ui.Presses
import java.time.Instant
import java.time.LocalDateTime

/** The made-up world of the mock-up, as Score would tell it. */
object MadeUp {
    val now: LocalDateTime = LocalDateTime.of(2026, 12, 25, 19, 42)
    private const val AT = "2026-12-25T18:40:00Z"
    private fun agent(id: String, role: String, color: String, shape: String, state: String = "idle") = Agent(id, id, role, color, shape, state, null)
    private fun chat(id: String, name: String, agentId: String? = null, members: List<String> = emptyList(), working: List<String> = emptyList()) =
        Chat(id, if (agentId == null) "room" else "agent", name, agentId, members, 0, working, false)
    private fun task(title: String, column: String, agentId: String?, note: String?) = Task(title, "T-1", title, column, agentId, null, note, AT)

    val settings = PhoneSettings(waits = true, done = true, messages = false, hideDetails = true, quiet = PhoneSettings.Quiet(true, "22:00", "07:00", "UTC"))
    val inside = Inside(
        connection = Connection.Here(Place.HOME),
        readAt = Instant.parse("2026-12-25T19:42:00Z"),
        home = Home(Home.Main("lead", "c-lead", "t"), waiting = 2, working = 1),
        messages = listOf(
            Message("1", null, AT, false, listOf(TextPart("Why did search get slow last week?"))),
            Message("2", "lead", AT, false, listOf(StepsPart(5), TextPart("The index was rebuilt on every save. builder fixed it and reviewer checked it."))),
        ),
        agents = listOf(
            agent("lead", "Leads the team", "#7c6cf2", "ball"),
            agent("builder", "Builds features", "#2fbf8f", "square", "working"),
            agent("reviewer", "Checks work before it ships", "#e0a526", "flower"),
            agent("designer", "Screens, boards and images", "#ec5f7e", "blob"),
        ).associateBy { it.id },
        chats = listOf(
            chat("r2", "Start page", members = listOf("lead", "designer"), working = listOf("designer")),
            chat("r1", "Release 2.4", members = listOf("builder", "reviewer")),
            chat("c-lead", "lead", "lead"), chat("c-builder", "builder", "builder"),
            chat("c-reviewer", "reviewer", "reviewer"), chat("c-designer", "designer", "designer"),
        ),
        tasks = listOf(
            task("Dark mode on phones", "todo", "builder", "Starts tomorrow at 09:00"),
            task("Compare three hosting plans", "todo", "lead", "Starts after T-3"),
            task("Write the release notes", "doing", "builder", null),
            task("Pick a photo for the start page", "needs_you", "designer", "Asks you"),
            task("Slow search", "done", "reviewer", null),
        ),
        waiting = listOf(
            Approval("a", "builder", "builder", "Push the release branch?", "git push origin release", listOf("Asked in Release 2.4", "It sends something to another computer."), "r1"),
            Question("q", "designer", "Which photo do you like?", null),
        ),
        device = Device("5b1f3b46-55de-4a53-8d0a-2f0f7c0f9a77", "My phone", AT, true, settings),
    )
}

/** Writes down what was pressed. */
class Pressed : Presses {
    val all = mutableListOf<String>()
    var settings = MadeUp.settings
    override fun scanned(text: String) = false
    override fun cancelLinking() { all += "cancel" }
    override fun unlock() { all += "unlock" }
    override fun again() { all += "again" }
    override fun linkAgain() { all += "link again" }
    override fun change(what: (PhoneSettings) -> PhoneSettings) { settings = what(settings); all += "change" }
    override fun lockAfter(minutes: Int) { all += "lock after $minutes" }
    override fun unlink() { all += "unlink" }
}
