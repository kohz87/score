package app.score.companion.model

import app.score.companion.core.api.PhoneSettings
import app.score.companion.core.net.Mark
import app.score.companion.core.net.Told
import app.score.companion.core.net.waitSeconds
import app.score.companion.core.talk.News
import app.score.companion.core.talk.Talk
import app.score.companion.core.talk.listen
import java.time.Instant
import kotlin.time.ComparableTimeMark
import kotlin.time.Duration
import kotlin.time.Duration.Companion.milliseconds
import kotlin.time.Duration.Companion.seconds
import kotlin.time.TimeSource
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

private val AGAIN = 30.seconds
private val SHUT_OUT = 60.seconds
/** A connection that lasted this long was a good one, and the next is made at once. */
private val LASTED = 60.seconds
private const val TOO_LONG = "Score took too long to answer this. Everything else goes on."
private const val ODD = "Score said something this app doesn’t understand. An update may help."
/** Chats that are kept in memory besides those on the screen. */
private const val MOST_TALKS = 8

/** The task whose page is open, among what is read. */
private data object OpenTask

/** What only the whole model knows. */
interface LiveOwner {
    /** Settings that were read, unless some were changed meanwhile. */
    suspend fun settingsRead(settings: PhoneSettings, isWhole: Boolean)
    val changes: Int
    /** What waits was read: whatever isn't in it is over. */
    suspend fun waitingRead(inside: Inside)
    /** Score answers again. */
    fun reached()
    /** The screen of an agent went on or off. */
    fun screenMoved(agentId: String?)
    /** A note was written, moved or deleted; its path. */
    fun noteMoved(path: String?)
    /** Whose days Reports counts by. */
    val timezone: String
}

/**
 * Keeps what is on the screen as it is in Score, as long as somebody looks. The stream says what has changed, and only that is read again,
 * when it is on the screen, and not more often than a person can follow. Without a stream all is read every 30 seconds.
 */
class Live(
    private val reading: Reading, private val state: MutableStateFlow<Inside>, private val owner: LiveOwner,
    private val now: () -> Instant, private val time: TimeSource.WithComparableMarks,
) {
    private val wake = Channel<Unit>(Channel.CONFLATED)
    private val stale = mutableSetOf<Part>()
    private val staleTalks = mutableSetOf<ChatKey>()
    private val readLast = mutableMapOf<Any, ComparableTimeMark>()
    private var everything = true
    private var isTaskStale = false
    private val staleLooks = mutableSetOf<Look>()

    /** Messages of another conversation in the same chat: their words aren't shown here, and reading again wouldn't bring them. */
    private val elsewhere = mutableSetOf<Pair<ChatKey, String>>()

    private var mark: Mark? = null
    private val isReached = MutableStateFlow(false)

    @Volatile
    private var isListening = false

    var shown = Shown()
        private set

    fun show(what: Shown) {
        // Whoever goes there sees it as it is now.
        staleLooks += what.looks - shown.looks
        shown = what
        what.chat?.let { if (it !in state.value.talks) staleTalks += it }
        if (what.task != state.value.outcome?.taskId) {
            state.update { it.copy(outcome = what.task?.let(Outcome::Reading), starting = null) }
            isTaskStale = what.task != null
        }
        wake.trySend(Unit)
    }

    /** The person did something to the task that is open. */
    fun touchTask() {
        isTaskStale = true
        touch(null, Part.TASKS, Part.WAITING, Part.HOME)
    }

    /** The person paused or resumed agents, or gave one another model. */
    fun touchAgents() {
        staleLooks += Look.Agents
        touch(null, Part.AGENTS, Part.HOME)
    }

    /** The person did something that changes this. */
    fun touch(chat: ChatKey? = null, vararg parts: Part) {
        stale += parts
        chat?.let(staleTalks::add)
        wake.trySend(Unit)
    }

    /** Until Score says that it is over: `Removed` or `TooOld`. */
    suspend fun run(): Told.Trouble = coroutineScope {
        everything = true
        mark = null
        reading.lookAround()
        val listening = launch { listening() }
        try {
            readings()
        } finally {
            isListening = false
            isReached.value = false
            listening.cancel()
        }
    }

    private suspend fun readings(): Told.Trouble {
        var failures = 0
        while (true) {
            val trouble = if (everything) all() else some()
            failures = if (trouble is Told.NotReached) failures + 1 else 0
            val (pause, connection) = when (trouble) {
                null -> null to null
                is Told.NotReached -> waitSeconds(failures).let { it.seconds to Connection.NotReached(now().plusSeconds(it.toLong()), trouble.failure) }
                Told.ShutOut -> SHUT_OUT to Connection.ShutOut
                Told.Removed, is Told.TooOld -> return trouble
                // Score is there. One list that it refuses ends neither the stream nor the others.
                is Told.Refused -> null to Connection.Trouble(trouble.message)
                Told.NotUnderstood -> null to Connection.Trouble(ODD)
            }
            if (connection != null) state.update { it.copy(connection = connection) }
            if (pause == null) {
                if (!isReached.value) {
                    isReached.value = true
                    owner.reached()
                }
                rest(isOdd = state.value.connection is Connection.Trouble)
            } else {
                isReached.value = false
                delay(pause)
                everything = true
            }
        }
    }

    /** Until something on the screen is out of date and may be read again. After an odd answer all of it is asked for again in a while. */
    private suspend fun rest(isOdd: Boolean) {
        val from = time.markNow()
        while (true) {
            val next = next()
            if (everything || next == Duration.ZERO) return
            val poll = if (isListening && !isOdd) null else (AGAIN - from.elapsedNow()).coerceAtLeast(Duration.ZERO)
            if (poll == Duration.ZERO) {
                everything = true
                return
            }
            val wait = listOfNotNull(next, poll).minOrNull()
            if (wait == null) wake.receive() else withTimeoutOrNull(wait) { wake.receive() }
        }
    }

    private fun needed(): Set<Part> = setOf(Part.AGENTS, Part.HOME, Part.WAITING) + when {
        shown.chat != null -> setOf(Part.CHATS)
        shown.at == At.HOME -> setOf(Part.CHATS, Part.TASKS)
        shown.at == At.CHATS -> setOf(Part.CHATS)
        shown.at == At.TASKS -> setOf(Part.TASKS)
        else -> emptySet()
        // What it could wait for.
    } + if (shown.task != null) setOf(Part.TASKS) else emptySet()

    private fun neededTalk(): ChatKey? = shown.chat ?: state.value.mainChat?.takeIf { shown.at == At.HOME }

    /** The shortest time between two readings of the same. While agents work much changes, and nobody reads that fast. */
    private fun gapOf(what: Any): Duration = when (what) {
        Part.AGENTS -> 5_000
        Part.CHATS, Part.TASKS -> 3_000
        Part.HOME -> 2_000
        // One that took too long isn't asked all the time.
        Look.Agents -> if (Look.Agents in state.value.you.troubles) 30_000 else 2_000
        // Score counts all runs of the range for it.
        is Look.Reports -> 30_000
        else -> 1_000
    }.milliseconds

    private fun due(): List<Pair<Any, Duration>> = (listOfNotNull(neededTalk()?.takeIf { it in staleTalks }, OpenTask.takeIf { isTaskStale && shown.task != null }) + needed().filter { it in stale } + shown.looks.filter { it in staleLooks }).map { what ->
        what to (readLast[what]?.let { gapOf(what) - it.elapsedNow() } ?: Duration.ZERO).coerceAtLeast(Duration.ZERO)
    }

    private fun next(): Duration? = due().minOfOrNull { it.second }

    private suspend fun some(): Told.Trouble? {
        for ((what, wait) in due()) if (wait == Duration.ZERO) when (what) {
            is ChatKey -> talk(what)
            OpenTask -> task()
            is Look -> look(what)
            else -> part(what as Part)
        }?.let { return it }
        return null
    }

    /** The one that is open. That Score doesn't have it is said there, and is no trouble of the connection. */
    private suspend fun task(): Told.Trouble? {
        val id = shown.task ?: return null
        isTaskStale = false
        readLast[OpenTask] = time.markNow()
        return when (val told = reading.api.task(id)) {
            is Told.Good -> null.also { state.update { it.withTask(told.value) } }
            is Told.Trouble -> {
                state.update { if (it.outcome?.taskId != id || it.outcome is Outcome.There && told !is Told.Refused) it else it.copy(outcome = Outcome.Not(id, sentenceOf(told))) }
                told.takeUnless { it is Told.Refused }?.also { isTaskStale = true }
            }
        }
    }

    /** What Score says no to stands on its page, as with a task. So does silence, while Score answers other questions: only without those is it gone. */
    private suspend fun look(what: Look): Told.Trouble? {
        staleLooks -= what
        readLast[what] = time.markNow()
        val told = reading.look(what, owner.timezone)
        if (told is Told.Good) return null.also { state.update { it.copy(you = told.value(it.you)) } }
        val lost = if (told is Told.NotReached) reading.api.hello() as? Told.Trouble else told as Told.Trouble
        // Whoever offers models is asked again only when the person wants it.
        if (lost != null || what !is Look.Models) staleLooks += what
        if (lost == null) {
            readLast[what] = time.markNow()
            state.update { it.copy(you = it.you.run { copy(troubles = troubles + (what to TOO_LONG)) }) }
        }
        return lost
    }

    private suspend fun part(part: Part): Told.Trouble? {
        // Before the question: what changes while Score answers makes it old again.
        stale -= part
        readLast[part] = time.markNow()
        // Made before the question, so the answer has them, or they are gone again.
        val made = if (part == Part.TASKS) state.value.made.keys else emptySet()
        return when (val told = reading.one(part)) {
            is Told.Good -> null.also {
                state.update { told.value(it).run { copy(made = this.made - made) } }
                if (part == Part.WAITING) owner.waitingRead(state.value)
            }
            is Told.Trouble -> told.also { stale += part }
        }
    }

    private suspend fun talk(key: ChatKey): Told.Trouble? {
        staleTalks -= key
        readLast[key] = time.markNow()
        return when (val told = reading.talk(key, state.value.talks[key] ?: Talk())) {
            is Told.Good -> null.also { state.update { it.withTalk(key, told.value) } }
            is Told.Trouble -> told.also { staleTalks += key }
        }
    }

    private fun Inside.withTalk(key: ChatKey, change: (Talk) -> Talk): Inside {
        val talk = change(talks[key] ?: Talk())
        // The one that was looked at last stands at the end.
        val all = (talks - key) + (key to talk)
        val old = all.keys.filter { it != mainChat && it != shown.chat && it != key }.take(maxOf(0, all.size - MOST_TALKS))
        val there = talk.items.mapTo(HashSet()) { it.id }
        return copy(talks = all - old.toSet(), sent = sent.filterKeys { it !in there })
    }

    /** Everything, one after the other over one connection. */
    private suspend fun all(): Told.Trouble? {
        everything = false
        val changes = owner.changes
        val hello = when (val told = reading.api.hello()) {
            is Told.Good -> told.value
            is Told.Trouble -> return told
        }
        if (mark == null) mark = Mark(hello.epoch, hello.seq)
        state.update { it.withNewest(hello.newest) }
        // Older than this answer nothing is, but the chats that nobody sees now.
        staleTalks += state.value.talks.keys
        var odd: Told.Trouble? = null
        val device = reading.api.device()
        when (device) {
            is Told.Good -> state.update { old ->
                // Settings may have been pressed meanwhile, and they are the newer ones.
                if (changes == owner.changes) old.copy(device = device.value) else old.copy(device = old.device ?: device.value)
            }
            is Told.Refused, Told.NotUnderstood -> odd = device as Told.Trouble
            is Told.Trouble -> return device
        }
        val steps = Part.entries.map<Part, suspend () -> Told.Trouble?> { { part(it) } } + { neededTalk()?.let { talk(it) } } + { task() }
        for (step in steps) when (val trouble = step()) {
            null -> Unit
            is Told.Refused, Told.NotUnderstood -> odd = trouble
            else -> return trouble
        }
        if (odd == null) state.update { it.copy(readAt = now(), connection = Connection.Here(reading.place)) }
        if (device is Told.Good && changes == owner.changes) owner.settingsRead(device.value.settings, odd == null)
        // The last, for one of these can take long, and the rest is there already.
        for (what in shown.looks) when (val trouble = look(what)) {
            null -> Unit
            is Told.Refused, Told.NotUnderstood -> odd = trouble
            else -> return trouble
        }
        return odd
    }

    // The stream

    private suspend fun listening() {
        val door = reading.stream ?: return
        var failures = 0
        var couldOpen = true
        while (true) {
            isReached.first { it }
            val from = time.markNow()
            var wasOpen = false
            door.listen(mark, {
                wasOpen = true
                isListening = true
                wake.trySend(Unit)
            }) { news, at ->
                news.forEach(::take)
                mark = at
            }
            isListening = false
            // Whether Score is still there the next reading says; asked once, or a network that lets no stream through would double them all.
            if (couldOpen && !wasOpen) everything = true
            couldOpen = wasOpen
            wake.trySend(Unit)
            failures = if (wasOpen && from.elapsedNow() >= LASTED) 0 else failures + 1
            delay(waitSeconds(failures).seconds)
        }
    }

    private fun take(news: News) {
        when (news) {
            News.Anew -> everything = true
            is News.Piece -> state.value.talks.keys.filter { it.chatId == news.written.chatId }.forEach { key ->
                var isKnown = true
                state.update { all ->
                    val (talk, known) = all.talks.getValue(key).written(news.seq, news.written)
                    isKnown = known
                    all.copy(talks = all.talks + (key to talk))
                }
                if (!isKnown && elsewhere.add(key to news.written.messageId)) staleTalks += key
            }
            is News.Moved -> when (news.what) {
                "chat" -> {
                    stale += Part.CHATS
                    staleTalks += state.value.talks.keys.filter { it.chatId == news.id }
                }
                "chats" -> stale += Part.CHATS
                "waiting" -> stale += setOf(Part.WAITING, Part.HOME)
                // What a task needs of the person stands among what waits.
                "task" -> {
                    stale += setOf(Part.TASKS, Part.WAITING, Part.HOME)
                    if (news.id == null || news.id == shown.task) isTaskStale = true
                }
                "agent" -> stale += setOf(Part.AGENTS, Part.HOME)
                "home" -> stale += Part.HOME
                "note" -> owner.noteMoved(news.id)
                // The messages and the task that lead there say so themselves.
                "screen" -> {
                    stale += Part.HOME
                    staleTalks += state.value.talks.keys
                    isTaskStale = shown.task != null
                    owner.screenMoved(news.id)
                }
            }
            // The bell is read anew when something waits; notifications come over a connection of their own (`told/`).
            is News.Told, is News.Stands -> Unit
        }
        // Not the models: whoever offers them is asked each time, and agents begin and end all day.
        if (news is News.Moved && news.what in setOf("agent", "home", "task", "screen")) staleLooks += shown.looks.filter { it !is Look.Models }
        wake.trySend(Unit)
    }

    /** The page before the oldest message. */
    suspend fun older(key: ChatKey) {
        val before = state.value.talks[key]?.before ?: return
        if (key in state.value.olderAsked) return
        state.update { it.copy(olderAsked = it.olderAsked + key, olderFailed = it.olderFailed - key) }
        var isGood = false
        try {
            val told = reading.api.messages(key.chatId, key.topicId, PAGE, before)
            if (told is Told.Good) {
                isGood = true
                state.update { it.withTalk(key) { talk -> talk.older(told.value, before) } }
            }
        } finally {
            state.update { it.copy(olderAsked = it.olderAsked - key, olderFailed = if (isGood) it.olderFailed else it.olderFailed + key) }
        }
    }
}
