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
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

/**
 * "Share to Score" in another app. Any app can start it, so it shows nothing of Score, sends nothing and answers nothing: it copies what it was
 * given, sealed, while Android still lets it read that, and opens the app. There the person sees it behind the lock, and only their press sends it.
 */
class ShareIn : ComponentActivity() {
    private val work = CoroutineScope(Dispatchers.IO)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // Made anew after Android ended it: the right to read is gone, and what was copied is there already.
        if (savedInstanceState != null) return finish()
        val wait = ProgressBar(this).apply { contentDescription = "Score takes it over" }
        setContentView(FrameLayout(this).apply { addView(wait, FrameLayout.LayoutParams(FrameLayout.LayoutParams.WRAP_CONTENT, FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.CENTER)) })
        val phone = (application as CompanionApp).phone
        // Apart, for an app that never answers holds the one who asks it.
        val taking = work.async { given(intent).let { if (it == null) "There was nothing in it that Score takes." else phone.take(it).orEmpty() } }
        lifecycleScope.launch {
            end(withTimeoutOrNull(LONGEST_MS) { taking.await() } ?: "That app gave nothing for a minute. Nothing was taken.".also { taking.cancel() })
        }
    }

    private fun end(why: String) {
        if (why.isNotEmpty()) Toast.makeText(this, why, Toast.LENGTH_LONG).show()
        else startActivity(Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        finish()
    }

    private companion object { const val LONGEST_MS = 60_000L }
}
