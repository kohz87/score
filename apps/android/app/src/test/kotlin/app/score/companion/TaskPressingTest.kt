package app.score.companion

import androidx.activity.ComponentActivity
import androidx.compose.foundation.text.input.setTextAndPlaceCursorAtEnd
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasScrollToIndexAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToIndex
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.unit.Density
import app.score.companion.core.api.Agent
import app.score.companion.core.api.OtherWaiting
import app.score.companion.core.api.TaskDetail
import app.score.companion.core.task.LATE
import app.score.companion.core.task.NewTask
import app.score.companion.core.task.When
import app.score.companion.model.FileAt
import app.score.companion.model.Inside
import app.score.companion.model.Outcome
import app.score.companion.model.boxOf
import app.score.companion.model.paperOf
import app.score.companion.ui.Nav
import app.score.companion.ui.Places
import app.score.companion.ui.ScoreLook
import app.score.companion.ui.SheetKind
import app.score.companion.ui.Tab
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** The board and the pages of a task under the finger. */
@RunWith(RobolectricTestRunner::class)
@Config(application = android.app.Application::class)
class TaskPressingTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()
    private val pressed = Pressed()
    private val nav = Nav(Tab.TASKS)
    private var inside by mutableStateOf(MadeUp.inside)

    private fun show(now: Inside = MadeUp.inside) {
        inside = now
        compose.setContent { ScoreLook(true) { Places(inside, pressed, MadeUp.now, nav) } }
    }
    private fun open(task: TaskDetail, more: Inside.() -> Inside = { this }) {
        nav.task(task.id)
        show(MadeUp.inside.copy(outcome = Outcome.Reading(task.id)).withTask(task).more())
    }
    private val list get() = compose.onNode(hasScrollToIndexAction())
    private fun reach(words: String) {
        list.performScrollToNode(hasText(words))
        compose.onNode(hasText(words) and hasClickAction()).performClick()
    }
    private fun last() = pressed.all.last()

    @Test
    fun `a card opens its task, and back leads to the same column`() {
        show()
        compose.onNodeWithText("Doing 1").performClick()
        compose.onNodeWithText("Write the release notes").performClick()
        assertEquals("Write the release notes", nav.task)
        compose.runOnIdle { assertEquals("Write the release notes", pressed.shown?.task) }
        compose.onNodeWithText("Reading it from Score…").assertExists()
        compose.runOnIdle { nav.back() }
        compose.onNodeWithText("Write the release notes").assertExists()
        assertEquals(Tab.TASKS, nav.tab)
    }

    @Test
    fun `the board is searched by words and by agent, and shows all of it again`() {
        show()
        compose.onNodeWithContentDescription("Find a task").performClick()
        compose.onNodeWithContentDescription("Find a task").performTextInput("hosting")
        compose.onNodeWithText("To do 1").assertExists()
        compose.onNodeWithText("Dark mode on phones").assertDoesNotExist()
        compose.onNodeWithText("Of all agents").performClick()
        compose.onNodeWithText("builder").performClick()
        compose.onNodeWithText("Nothing here with these words or this agent.").assertExists()
        compose.onNodeWithContentDescription("Show all tasks").performClick()
        compose.onNodeWithText("Dark mode on phones").assertExists()
        compose.onNodeWithText("To do 2").assertExists()
    }

    @Test
    fun `with the largest letters each column stands there whole, and any of them can be chosen`() {
        inside = MadeUp.inside
        compose.setContent {
            CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, 2f)) { ScoreLook(true) { Places(inside, pressed, MadeUp.now, nav) } }
        }
        for (words in listOf("To do 2", "Doing 1", "Needs you 2", "Done 1")) {
            val tab = compose.onNode(hasText(words) and hasClickAction()).fetchSemanticsNode()
            assertEquals(words, tab.size.width.toFloat(), tab.boundsInRoot.width, 1f)
        }
        compose.onNodeWithText("Done 1").performClick()
        compose.onNodeWithText("Done 1").assertIsSelected()
    }

    @Test
    fun `three hundred tasks draw only what is seen`() {
        val many = List(300) { n -> MadeUp.task("Task number $n", "todo", "builder", null) }
        show(MadeUp.inside.copy(tasks = many))
        compose.onNodeWithText("To do 300").assertExists()
        assertTrue(compose.onAllNodes(hasText("Task number", substring = true)).fetchSemanticsNodes().size < 20)
        list.performScrollToNode(hasText("Task number 299"))
        compose.onNodeWithText("Task number 299").assertExists()
    }

    @Test
    fun `each move is a press for the task as it stood there, and a grave one asks first`() {
        open(MadeUp.doing)
        reach("Stop")
        assertEquals(SheetKind.SURE, nav.sheet)
        compose.onNodeWithText("Keep working").performClick()
        assertTrue(pressed.all.none { it.startsWith("stop") })
        reach("Stop")
        // It moved on under the question: nothing is left to say yes to.
        compose.runOnIdle { inside = inside.withTask(MadeUp.finishedAs("t3")) }
        compose.onNodeWithText("Stop and move").assertDoesNotExist()
        compose.onNodeWithText("This changed meanwhile, and that isn’t possible any more.").assertExists()
        compose.runOnIdle { nav.close(); inside = inside.withTask(MadeUp.doing) }
        reach("Stop")
        compose.onNodeWithText("Stop and move").performClick()
        assertEquals("stop t3 as of ${MadeUp.doing.changedAt}", last())
    }

    @Test
    fun `a question is answered with what its agent offers or in own words, which stay until they are sent`() {
        open(MadeUp.asking)
        compose.onNodeWithText("Which of the two plans?").assertExists()
        compose.onNodeWithText("The cheap one").performClick()
        assertEquals("answer t2 as of ${MadeUp.asking.changedAt}: The cheap one", last())
        reach("Answer")
        pressed.reply(boxOf("t2", "answer")).setTextAndPlaceCursorAtEnd("Both, for a month")
        compose.onNodeWithText("Send").performClick()
        assertEquals("answer t2 as of ${MadeUp.asking.changedAt}: Both, for a month", last())
        assertEquals("Both, for a month", pressed.reply(boxOf("t2", "answer")).text.toString())
    }

    @Test
    fun `who does it and when it starts are changed on their sheets, but only where Score says so`() {
        open(MadeUp.planned) { copy(agents = agents + ("designer" to agents.getValue("designer").run { Agent(id, name, role, color, shape, state, doing, "It is paused.") })) }
        list.performScrollToNode(hasText("Who does it"))
        compose.onNodeWithText("Who does it").performClick()
        compose.onNodeWithText("designer: It is paused.").assertExists()
        compose.onNodeWithText("reviewer").performClick()
        assertEquals("edit t4 reviewer null null", last())
        list.performScrollToNode(hasText("When does it start?"))
        compose.onNodeWithText("When does it start?").performClick()
        compose.onNodeWithText("Now").performClick()
        compose.onNodeWithText("Save").performScrollTo().performClick()
        assertEquals("edit t4 null now null", last())
        list.performScrollToNode(hasText("I want to check the result"))
        compose.onNodeWithText("I want to check the result").performClick()
        assertEquals("edit t4 null null true", last())
        compose.runOnIdle { inside = inside.withTask(MadeUp.finished); nav.task(MadeUp.finished.id) }
        compose.runOnIdle { inside = inside.copy(outcome = Outcome.There(MadeUp.finished.id, MadeUp.finished)) }
        list.performScrollToNode(hasText("Who does it"))
        compose.onNode(hasText("Who does it") and hasClickAction()).assertDoesNotExist()
    }

    @Test
    fun `work that waits for a Start is read to its end before the finger is asked`() {
        open(MadeUp.starting(40))
        assertTrue(pressed.sawStart.any { it.second.piece == 0 })
        assertTrue("only what was on the screen counts", pressed.sawStart.none { it.second.piece == 40 })
        val card = MadeUp.starting(40).starting!!
        list.performScrollToNode(hasText("Start now"))
        compose.onNodeWithText("Start now").assertIsNotEnabled()
        for (n in 0 until 44) list.performScrollToIndex(n)
        assertEquals((0..40).toSet(), pressed.sawStart.map { it.second.piece }.toSet())
        compose.runOnIdle { inside = pressed.sawStart.fold(inside) { all, (_, now) -> all.copy(starting = all.starting!!.saw(now)) } }
        reach("Start now")
        assertEquals("start ${card.id} now", last())
        // What is signed is started by its own button alone.
        assertTrue(pressed.all.none { it.startsWith("start_now") })
    }

    @Test
    fun `a result shows its words, files, cost and time, and is told as seen`() {
        open(MadeUp.finished)
        compose.runOnIdle { assertEquals(1, pressed.all.count { it == "opened t5" }) }
        compose.onNodeWithText("The third plan is the cheapest.").assertExists()
        for (words in listOf("14 min", "About $0.12")) {
            list.performScrollToNode(hasText(words))
            compose.onNodeWithText(words).assertExists()
        }
        list.performScrollToNode(hasText("plans.html"))
        compose.onNodeWithText("plans.html").performScrollTo().performClick()
        compose.waitForIdle()
        assertEquals("read plans.html", last())
        val file = FileAt("c-builder", "r", 2, "plans.html", "t5")
        compose.runOnIdle { pressed.paper = paperOf(file, "<h1>Plans</h1>\n<script>alert(1)</script>".toByteArray()); nav.close() }
        compose.onNodeWithText("plans.html").performClick()
        // As it was written; nothing of it is a page.
        compose.onNodeWithText("<script>alert(1)</script>").assertExists()
        compose.onNodeWithContentDescription("Save this file").performClick()
        assertEquals("save plans.html", last())
    }

    @Test
    fun `the bell leads to the task where everything can be pressed`() {
        val item = OtherWaiting("needs:t2", "T-2 asks you something", null, OtherWaiting.About("Compare", null, MadeUp.asking.need), taskId = "t2")
        show(MadeUp.inside.copy(waiting = listOf(item)))
        compose.runOnIdle { nav.over(SheetKind.NEEDS) }
        compose.onNodeWithText("Answer it in Score on the web.").assertDoesNotExist()
        compose.onNodeWithText("Open the task").performClick()
        assertEquals("t2", nav.task)
    }

    @Test
    fun `a new task needs words and somebody, says when it starts, and can't be made twice`() {
        show()
        compose.onNodeWithText("New task").performClick()
        compose.onNodeWithText("Create task").assertIsNotEnabled()
        pressed.newTask.title.setTextAndPlaceCursorAtEnd("Compare three plans")
        compose.waitForIdle()
        compose.onNodeWithText("Nobody yet").performScrollTo().performClick()
        compose.onNodeWithText("Create task").assertIsNotEnabled()
        compose.onNodeWithText("I start it myself").performScrollTo().performClick()
        compose.onNodeWithText("At a time").performScrollTo().performClick()
        compose.onNodeWithText("builder").performScrollTo().performClick()
        compose.onNodeWithText("Create task").assertIsNotEnabled()
        compose.onNodeWithText("Tomorrow 9:00").performScrollTo().performClick()
        compose.onNodeWithText("+ Also wait for other tasks").performScrollTo().performClick()
        compose.onNodeWithText("Write the release notes").performScrollTo().performClick()
        assertEquals(listOf("Write the release notes"), pressed.newTask.form.begins.after)
        compose.onNodeWithText("After T-1, not before tomorrow 9:00").assertExists()
        compose.onNodeWithText("Create task").performScrollTo().performClick()
        assertEquals("create Compare three plans", last())
        assertEquals(false, nav.isNew)
    }

    @Test
    fun `one that waited too long stands over every column until the person says when`() {
        val late = NewTask("k1", "Look at the logs", agentId = "builder", refused = LATE, isLate = true)
        val waits = NewTask("k2", "Read the mails", agentId = "lead", begins = When(When.MYSELF))
        show(MadeUp.inside.copy(kept = listOf(late, waits)))
        compose.onNodeWithText("To do 3").assertExists()
        compose.onNodeWithText("Not sent yet", substring = true).assertExists()
        compose.onNodeWithText("Done 1").performClick()
        compose.onNodeWithText(LATE).assertExists()
        compose.onAllNodesWithText("Read the mails").assertCountEquals(0)
        compose.onNodeWithText("Start now").performClick()
        assertEquals("yes Look at the logs null", last())
        compose.onNodeWithText("Another time").performClick()
        compose.onNodeWithText("At a time").performClick()
        compose.onNodeWithText("In 1 hour").performClick()
        compose.onNodeWithText("Save").performScrollTo().performClick()
        assertEquals("yes Look at the logs wait", last())
        compose.onNodeWithText("Take back").performClick()
        assertTrue(nav.isNew)
        assertEquals("take back Look at the logs", last())
    }

    @Test
    fun `everything to press on these pages has words and room for a thumb, with the largest letters too`() {
        open(MadeUp.asking) { copy(kept = listOf(NewTask("k1", "Look at the logs", refused = LATE, isLate = true))) }
        val places: List<Nav.() -> Unit> = listOf(
            { go(Tab.TASKS) }, { write() }, { task("t2") }, { task("t2"); over(SheetKind.WORDS, "answer") }, { task("t2"); over(SheetKind.SURE, "archive") },
            { task("t2"); over(SheetKind.WHO) }, { over(SheetKind.WHEN) }, { go(Tab.TASKS); over(SheetKind.ONLY) },
        )
        var n = 0
        for (place in places) {
            compose.runOnIdle { nav.place(); inside = inside.copy(outcome = Outcome.There("t2", MadeUp.asking)) }
            for (node in compose.onAllNodes(hasClickAction()).fetchSemanticsNodes()) {
                n += 1
                val words = node.config.getOrElse(SemanticsProperties.Text) { emptyList() }.joinToString { it.text } + node.config.getOrElse(SemanticsProperties.ContentDescription) { emptyList() }.joinToString()
                assertTrue("${node.config}", words.isNotBlank() || SemanticsActions.SetText in node.config)
                // What is half behind an edge is whole after scrolling.
                val isWhole = node.boundsInRoot.height >= node.size.height - 1
                if (isWhole) assertTrue("$words: ${node.touchBoundsInRoot.height}", node.touchBoundsInRoot.height / compose.density.density >= 47.5f)
            }
        }
        assertTrue("$n", n > 60)
    }
}
