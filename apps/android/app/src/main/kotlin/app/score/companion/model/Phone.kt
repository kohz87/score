package app.score.companion.model

import app.score.companion.core.Base64Url
import app.score.companion.core.keep.AppLock
import app.score.companion.core.keep.LinkRecord
import app.score.companion.core.link.ApprovalKey
import app.score.companion.core.net.Door
import app.score.companion.core.net.Line
import app.score.companion.core.net.PhoneIdentity
import app.score.companion.core.net.PinnedTls
import java.time.Instant

/** What the app needs of the phone. The model knows nothing else of Android, so tests give it a made-up one. */
interface Phone {
    /** How the person will know it on Score's card. */
    val name: String
    val timezone: String
    val hasScreenLock: Boolean
    val lock: AppLock
    fun now(): Instant

    fun link(): LinkRecord?
    fun keep(record: LinkRecord)
    fun identity(): PhoneIdentity?

    /** New keys, in place of any there were. The second is null on a phone without a strong fingerprint or face. */
    fun newKeys(): Pair<PhoneIdentity, ApprovalKey?>

    /** The link, the keys, all of it. */
    fun forget()
}

fun doorOf(record: LinkRecord, identity: PhoneIdentity): Door {
    val tls = PinnedTls(checkNotNull(Base64Url.read(record.scoreKey, 32)), identity)
    return Door(record.home, record.outside, { Line(it.address, tls, Line.Times(it.connectMs, it.readMs)) })
}
