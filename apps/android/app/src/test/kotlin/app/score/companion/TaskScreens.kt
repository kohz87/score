package app.score.companion

import androidx.compose.ui.test.hasScrollToIndexAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.ComposeTestRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performTextInput
import app.score.companion.core.api.TaskDetail
import app.score.companion.core.task.Begins
import app.score.companion.core.task.LATE
import app.score.companion.core.task.NewTask
import app.score.companion.core.task.TaskForm
import app.score.companion.core.task.When
import app.score.companion.core.task.WhenForm
import app.score.companion.model.FileAt
import app.score.companion.model.Inside
import app.score.companion.model.Outcome
import app.score.companion.model.paperOf
import app.score.companion.ui.Nav
import app.score.companion.ui.SheetKind
import app.score.companion.ui.Tab

/** One screen for `ScreensTest`: where the person is, what stands there, and what they do before the picture. */
class TaskScreen(val nav: () -> Nav, val inside: Inside = MadeUp.inside, val pressed: Pressed.() -> Unit = {}, val go: ComposeTestRule.() -> Unit = {})

private fun page(task: TaskDetail, sheet: SheetKind? = null, about: String = "", pressed: Pressed.() -> Unit = {}, go: ComposeTestRule.() -> Unit = {}) =
    TaskScreen({ Nav(Tab.TASKS, sheet = sheet, about = about, task = task.id) }, MadeUp.inside.copy(outcome = Outcome.Reading(task.id)).withTask(task), pressed, go)
private fun ComposeTestRule.reach(words: String) { onNode(hasScrollToIndexAction()).performScrollToNode(hasText(words)) }
private val written = TaskForm("Compare three hosting plans", "Price, speed and where the computers stand.", "builder", WhenForm(Begins.AFTER, both = true, date = "2026-12-26", time = "09:00", after = listOf("Write the release notes")))

val taskScreens: Map<String, TaskScreen> = mapOf(
    "tasks-needs" to TaskScreen({ Nav(Tab.TASKS) }) { onNodeWithText("Needs you 2").performClick() },
    "tasks-kept" to TaskScreen({ Nav(Tab.TASKS) }, MadeUp.inside.copy(kept = listOf(
        NewTask("k1", "Look at the logs", agentId = "builder", refused = LATE, isLate = true), NewTask("k2", "Sort the notes", agentId = "lead", begins = When(When.MYSELF)),
    ))),
    "tasks-search" to TaskScreen({ Nav(Tab.TASKS) }) { onNodeWithContentDescription("Find a task").performClick(); onNodeWithContentDescription("Find a task").performTextInput("plans") },
    "tasks-only" to TaskScreen({ Nav(Tab.TASKS, sheet = SheetKind.ONLY) }),
    "bell-open-task" to TaskScreen({ Nav(sheet = SheetKind.NEEDS) }, MadeUp.inside.copy(waiting = listOf(MadeUp.waits(MadeUp.partly, "Two of three folders are moved.", "t2")))),
    "new" to TaskScreen({ Nav(Tab.TASKS, isNew = true) }),
    "new-after" to TaskScreen({ Nav(Tab.TASKS, isNew = true) }, pressed = { newTask.put(written) }),
    "new-shared" to TaskScreen({ Nav(Tab.TASKS, isNew = true) }, pressed = { newTask.put(TaskForm("Is this a good way to choose?", shared = "How to choose a hosting plan\n\nhttps://example.com/hosting-guide")) }),
    "task-planned" to page(MadeUp.planned), "task-doing" to page(MadeUp.doing), "task-asks" to page(MadeUp.asking),
    "task-done" to page(MadeUp.finished), "task-done-end" to page(MadeUp.finished) { reach("Archive") },
    "task-start" to page(MadeUp.starting(6)), "task-start-end" to page(MadeUp.starting(6)) { reach("Start now") },
    "task-who" to page(MadeUp.planned, SheetKind.WHO), "task-when" to page(MadeUp.planned, SheetKind.WHEN),
    "task-change" to page(MadeUp.finished, SheetKind.WORDS, "request_changes"), "task-sure" to page(MadeUp.doing, SheetKind.SURE, "stop"),
    "task-html" to page(MadeUp.finished, SheetKind.PAPER, "r\n2", {
        paper = paperOf(FileAt("c-builder", "r", 2, "plans.html", "t5"), "<!doctype html>\n<h1>Three plans</h1>\n<p>The third one is the cheapest, and it stands in the same town.</p>\n<script>alert(1)</script>".toByteArray())
    }),
)
