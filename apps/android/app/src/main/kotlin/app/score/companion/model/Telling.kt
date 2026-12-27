package app.score.companion.model

import app.score.companion.core.api.About
import app.score.companion.core.keep.Way
import app.score.companion.core.told.Ledger
import app.score.companion.core.told.Step
import java.time.Instant
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow

/** The notification that the person came in by. */
data class CameFor(val id: String, val kind: String, val about: About, val at: Instant)

/** What Android lets this app do, and how it goes. */
data class TellState(
    /** Android shows its notifications. */
    val mayShow: Boolean = true,
    /** Saving battery holds it back while the phone sleeps. */
    val isHeldBack: Boolean = false,
    /** The person, or the phone's maker, forbids it to run while nobody looks. */
    val isForbidden: Boolean = false,
)

/** How the phone is told of something while nobody looks at the app. The model only says what the person wishes, and what they have seen. */
interface Telling {
    val state: StateFlow<TellState>
    val cameFor: MutableStateFlow<CameFor?>

    /** The card stands on the screen now. */
    fun arrived()

    /** The person looks at the app: what comes now needs no sound. */
    var isLooking: Boolean

    /** Starts what this way needs and ends the others; null and `NOT`: nothing runs. */
    fun follow(way: Way?)

    /** Asks Android again: the person may come from its settings. */
    fun look()
    suspend fun step(go: (Ledger) -> Step)

    /** The link is gone, and all that was told with it. */
    suspend fun forget()
}

/** For a phone that tells nothing. */
object Silent : Telling {
    override val state = MutableStateFlow(TellState())
    override val cameFor = MutableStateFlow<CameFor?>(null)
    override fun arrived() = Unit
    override var isLooking: Boolean
        get() = false
        set(_) = Unit
    override fun follow(way: Way?) = Unit
    override fun look() = Unit
    override suspend fun step(go: (Ledger) -> Step) = Unit
    override suspend fun forget() = Unit
}
