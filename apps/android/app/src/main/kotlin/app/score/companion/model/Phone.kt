package app.score.companion.model

import app.score.companion.core.Base64Url
import app.score.companion.core.keep.AppLock
import app.score.companion.core.keep.LinkRecord
import app.score.companion.core.keep.Vault
import app.score.companion.core.link.ApprovalKey
import app.score.companion.core.net.Door
import app.score.companion.core.net.Line
import app.score.companion.core.net.PhoneIdentity
import app.score.companion.core.net.PinnedTls
import app.score.companion.core.net.Try
import app.score.companion.core.talk.Outbox
import java.time.Instant
import kotlin.time.TimeSource

/** What the app needs of the phone. The model knows nothing else of Android, so tests give it a made-up one. */
interface Phone {
    /** How the person will know it on Score's card. */
    val name: String
    val timezone: String
    val hasScreenLock: Boolean
    val lock: AppLock
    fun now(): Instant

    /** Goes on evenly, whatever the person does with the clock. */
    val time: TimeSource.WithComparableMarks get() = TimeSource.Monotonic

    /** What waits to be sent, and its files. Sealed like the link. */
    val outbox: Outbox
    val vault: Vault

    /** Null: not linked. Throws CantRead when nobody can say it now; `identity` too. */
    fun link(): LinkRecord?
    fun keep(record: LinkRecord)
    fun identity(): PhoneIdentity?

    /** New keys, in place of any there were. The second is null on a phone without a strong fingerprint or face. */
    fun newKeys(): Pair<PhoneIdentity, ApprovalKey?>

    /** The link and the keys. What waits to be sent goes by `outbox.forget()`. */
    fun forget()
}

/** Three connections at most: what is asked, what is heard, and files, so that none waits for another. */
class Doors(val asks: Door, val stream: Door?, val files: Door)

private const val STREAM_READ_MS = 60_000L
private const val FILE_READ_MS = 30_000L
private const val FILE_MS = 180_000L

fun doorsOf(record: LinkRecord, identity: PhoneIdentity): Doors {
    val tls = PinnedTls(checkNotNull(Base64Url.read(record.scoreKey, 32)), identity)
    fun door(times: (Try) -> Line.Times) = Door(record.home, record.outside, { Line(it.address, tls, times(it)) })
    return Doors(
        door { Line.Times(it.connectMs, it.readMs) },
        // A sign of life comes every 25 seconds; after 60 without one it is connected anew.
        door { Line.Times(it.connectMs, STREAM_READ_MS, 0) },
        door { Line.Times(it.connectMs, FILE_READ_MS, FILE_MS) },
    )
}
