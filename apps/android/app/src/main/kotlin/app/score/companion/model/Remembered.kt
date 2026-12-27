package app.score.companion.model

import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import app.score.companion.core.api.Memory
import app.score.companion.core.api.NoteCalls
import app.score.companion.core.net.Told
import app.score.companion.core.note.Drafts
import app.score.companion.core.note.Forget
import app.score.companion.core.talk.PASSING
import app.score.companion.core.task.Press
import app.score.companion.core.task.PressKeys
import kotlin.time.Duration.Companion.seconds
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

/**
 * What agents remember. Forgetting is final in Score, so the phone waits eight seconds with it, as long as Undo stands there; whoever leaves the page has meant it.
 * Until Score has answered it stands in the sealed file: an app that ends in between does it at its next start. When in doubt nothing is forgotten: Score forgets
 * words, so of the same words twice only both go, there in the file, too.
 */
class Remembered(scope: CoroutineScope, private val keys: PressKeys, private val drafts: Drafts, private val api: () -> NoteCalls?, private val say: (String) -> Unit) {
    /** One line of the page. `n`: the same words may stand in a note twice, and each has its own Undo. Its etag is the note's, and changes with every other line. */
    data class Key(val path: String, val line: String, val n: Int)
    class Line(val fact: Memory.Fact, val key: Key)

    private val jobs = Jobs(scope)
    private val all = mutableStateMapOf<String, Memory>()
    private val troubles = mutableStateMapOf<String, String>()
    private class Going(val agentId: String, val fact: Memory.Fact, val wait: Job, val asked: Forget)
    private val going = LinkedHashMap<Key, Going>()
    /** These are forgotten for the person already. True: with Undo beside it. */
    private val hidden = mutableStateMapOf<Key, Boolean>()
    /** Score still has these, though the person pressed Forget: it says so, and they can press again. */
    private val stayed = mutableStateMapOf<Key, Unit>()
    /** The words that are written in place of a line; only in memory, for nothing here is sealed. */
    val corrections = mutableStateMapOf<Key, TextFieldState>()
    /** The correction on its way. */
    var sending by mutableStateOf<Key?>(null)
        private set

    fun of(agentId: String): Memory? = all[agentId]
    fun troubleOf(agentId: String): String? = troubles[agentId]
    fun linesOf(agentId: String): List<Line> {
        val before = HashMap<Pair<String, String>, Int>()
        return all[agentId]?.facts.orEmpty().map { Line(it, Key(it.path, it.line, before.merge(it.path to it.line, 1, Int::plus)!! - 1)) }
    }
    fun isGoing(line: Line) = hidden[line.key] == true
    fun isGone(line: Line) = hidden[line.key] == false
    fun hasStayed(line: Line) = line.key in stayed

    fun read(agentId: String) {
        val api = api() ?: return
        jobs.launch {
            when (val told = api.memory(agentId)) {
                is Told.Good -> {
                    all[agentId] = told.value
                    troubles -= agentId
                    val there = linesOf(agentId).mapTo(HashSet()) { it.key }
                    hidden.keys.filter { hidden[it] == false && it !in there }.forEach { hidden -= it }
                }
                is Told.Trouble -> troubles[agentId] = wordsOf(told)
            }
        }
    }

    fun correct(agentId: String, line: Line, text: String, name: String) {
        val fact = line.fact
        val words = text.replace(Regex("[\\s\\p{Z}\\p{Cc}]+"), " ").trim()
        if (words.isEmpty()) return say("Write something, or press Forget")
        if (words == fact.text.trim()) { corrections -= line.key; return }
        if (words.length > LONGEST) return say("That is too long for one memory. Shorten it, or write a note.")
        val api = api() ?: return
        if (sending != null) return
        sending = line.key
        jobs.launch {
            val press = keys.of(Press(fact.path, "correct ${fact.line}", fact.etag, words))
            val told = api.correct(agentId, press.key, fact, words)
            if (told is Told.Good || told is Told.Refused && told.code !in PASSING) keys.answered(press.press)
            sending = null
            when (told) {
                is Told.Good -> { say("Saved. $name knows it from now on"); corrections -= line.key }
                is Told.Refused -> say(if (told.code == "changed") "This was changed elsewhere meanwhile. Look at it again." else wordsOf(told))
                is Told.NotReached -> say("Score didn’t answer. Press Save again; it still counts once.")
                is Told.Trouble -> say(wordsOf(told))
            }
            read(agentId)
        }
    }

    fun forget(agentId: String, line: Line) {
        if (line.key in going) return
        stayed -= line.key
        hidden[line.key] = true
        val same = twins(agentId, line.fact.path, line.fact.line)
        val asked = Forget(agentId, line.fact.path, line.fact.line, keys.of(pressOf(line.fact.path, line.fact.line)).key, maxOf(same.size, 1))
        going[line.key] = Going(agentId, line.fact, jobs.launch { delay(UNDO_FOR); go(line.key) }, asked)
        if (same.all { it in hidden }) jobs.launch { drafts.put(asked) }
    }

    private fun pressOf(path: String, line: String) = Press(path, "forget $line", "")
    private fun twins(agentId: String, path: String, line: String) = linesOf(agentId).map { it.key }.filter { it.path == path && it.line == line }

    fun undo(line: Line) {
        val one = going.remove(line.key) ?: return
        one.wait.cancel()
        hidden -= line.key
        jobs.launch { drafts.drop(one.asked) }
        settle(one)
    }

    private fun go(key: Key) {
        val one = going.remove(key) ?: return
        hidden[key] = false
        settle(one)
    }

    /** Score forgets words, so the same words twice go together: only when the eight seconds of both are over, and not while one of them is to stay. */
    private fun settle(one: Going) {
        val same = twins(one.agentId, one.fact.path, one.fact.line)
        if (same.any { it in going }) return
        val over = same.filter { hidden[it] == false }
        if (same.isNotEmpty() && over.size < same.size) {
            if (over.isNotEmpty()) say("These words stand there more than once, and Score forgets them only together. Press Forget on each.")
            over.forEach { hidden -= it }
            jobs.launch { drafts.drop(one.asked) }
            return
        }
        asking += one.asked.key
        jobs.launch {
            val told = ask(one.asked) ?: return@launch
            if (told is Told.Trouble) {
                // It stands there again, for Score still has it.
                over.forEach { hidden -= it }
                drafts.drop(one.asked)
                if (told is Told.Refused && told.code == "not_forgotten") over.forEach { stayed[it] = Unit }
                else say(if (told is Told.NotReached) "Score didn’t answer, so nothing was forgotten for sure. Look at it again." else wordsOf(told))
            }
            read(one.agentId)
        }
    }

    /** By their keys, from the moment that it is certain: a job may begin later. */
    private val asking = HashSet<String>()
    private val done = HashSet<String>()
    private suspend fun ask(one: Forget): Told<Unit>? {
        val told = try { api()?.forget(one) } finally { asking -= one.key } ?: return null
        if (told is Told.Good) done += one.key
        if (told is Told.Good || told is Told.Refused && told.code !in PASSING) { keys.answered(pressOf(one.path, one.line)); drafts.drop(one) }
        return told
    }

    /** What the end of the app cut off. */
    fun reached() {
        for (one in drafts.forgets) if (going.values.none { it.asked.key == one.key } && asking.add(one.key)) jobs.launch { again(one) }
    }

    private suspend fun again(one: Forget) {
        // The same words may stand there once more since.
        val now = try { api()?.memory(one.agentId) } finally { asking -= one.key }
        if (now !is Told.Good || now.value.isAway) return
        if (now.value.facts.count { it.path == one.path && it.line == one.line } > one.many) {
            drafts.drop(one)
            return say("A memory you had pressed Forget on before the app ended stands there more than once now. It is still remembered.")
        }
        asking += one.key
        when (ask(one)) {
            is Told.Good -> say("A memory you had forgotten before the app ended is gone from Score now.")
            is Told.Refused -> if (drafts.forgets.none { it.key == one.key }) say("Score couldn’t forget a memory you had pressed Forget on before the app ended. It is still remembered.")
            else -> Unit
        }
    }

    /** Before the phone gives up its link: what waits is asked for now, and Score has some seconds for it. False: something that the person forgot here is still remembered. */
    suspend fun finish(): Boolean {
        val all = (going.values.map { it.asked.key } + drafts.forgets.map { it.key } + asking).toSet()
        leave()
        reached()
        withTimeoutOrNull(MOST) { while (asking.isNotEmpty()) delay(20) }
        // One that hangs would hold the line.
        jobs.end()
        return done.containsAll(all)
    }

    /** The page is left: what waits for its eight seconds goes now. */
    fun leave() = going.keys.toList().forEach { going[it]?.wait?.cancel(); go(it) }

    suspend fun forget() {
        jobs.end()
        going.clear()
        hidden.clear()
        stayed.clear()
        done.clear()
        asking.clear()
        corrections.clear()
        sending = null
        all.clear()
        troubles.clear()
    }

    private companion object {
        val UNDO_FOR = 8.seconds
        val MOST = 4.seconds
        const val LONGEST = 4_000
    }
}
