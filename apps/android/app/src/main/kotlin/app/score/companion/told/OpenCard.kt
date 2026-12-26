package app.score.companion.told

import android.app.Activity
import android.content.Intent
import android.os.Bundle
import app.score.companion.CompanionApp
import app.score.companion.MainActivity
import app.score.companion.model.CameFor
import java.time.Instant

/**
 * What a press on a notification starts. It shows nothing, says to the app which card the person came for, and opens it. Only this app can
 * start it, so the one part that others can start reads nothing from them.
 */
class OpenCard : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        AndroidShade.read(intent)?.let { (application as CompanionApp).telling.cameFor.value = CameFor(it.id, it.kind, it.about, Instant.now()) }
        startActivity(Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        finish()
    }
}
