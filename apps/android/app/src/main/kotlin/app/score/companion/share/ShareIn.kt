package app.score.companion.share

import android.content.Intent
import android.os.Bundle
import android.view.Gravity
import android.widget.FrameLayout
import android.widget.ProgressBar
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.lifecycle.lifecycleScope
import app.score.companion.CompanionApp
import app.score.companion.MainActivity
import app.score.companion.model.take
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

/**
 * "Share to Score" in another app. Any app can start it, so it shows nothing of Score, sends nothing and answers nothing: it copies what it was
 * given, sealed, while Android still lets it read that, and opens the app. There the person sees it behind the lock, and only their press sends it.
 */
class ShareIn : ComponentActivity() {
    private var taking: Deferred<String>? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // Made anew after Android ended it in the middle: the right to read is gone, and nobody else knows that it isn't there.
        if (savedInstanceState != null) return end("Android stopped this before Score had it. Share it again.")
        val wait = ProgressBar(this).apply { contentDescription = "Score takes it over" }
        setContentView(FrameLayout(this).apply { addView(wait, FrameLayout.LayoutParams(FrameLayout.LayoutParams.WRAP_CONTENT, FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.CENTER)) })
        val phone = (application as CompanionApp).phone
        val isItsTurn = AtomicBoolean()
        // Apart, for an app that never answers holds the one who asks it.
        val work = CoroutineScope(TAKERS).async {
            isItsTurn.set(true)
            given(intent).let { if (it == null) "There was nothing in it that Score takes." else phone.take(it).orEmpty() }
        }
        taking = work
        lifecycleScope.launch {
            val why = withTimeoutOrNull(LONGEST_MS) { work.await() }
            // Before the person reads that it isn't there.
            if (why == null) work.cancel()
            end(why ?: if (isItsTurn.get()) NOT_HANDED_OVER else HELD_UP)
        }
    }

    /** Also when the person goes back: what isn't here by then doesn't come after all. */
    override fun onDestroy() {
        taking?.cancel()
        super.onDestroy()
    }

    private fun end(why: String) {
        if (why.isNotEmpty()) Toast.makeText(this, why, Toast.LENGTH_LONG).show()
        else startActivity(Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        finish()
    }

    companion object {
        /** An app that never answers keeps the thread that asks it, so all of them together get four, and the rest of Score has its own. */
        private val TAKERS = Dispatchers.IO.limitedParallelism(4)
        private const val LONGEST_MS = 60_000L
        internal const val NOT_HANDED_OVER = "The other app didn’t hand it over within a minute, so Score has nothing of it. Try again there."
        internal const val HELD_UP = "Apps that shared something before this never handed it over and still hold Score up. Close them, or restart the phone. Then share it again."
    }
}
