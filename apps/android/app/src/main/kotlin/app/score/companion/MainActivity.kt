package app.score.companion

import android.os.Build
import android.os.Bundle
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.addCallback
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import app.score.companion.files.Pickers
import app.score.companion.keys.Finger
import app.score.companion.model.AppModel
import app.score.companion.model.Stage
import app.score.companion.ui.ScoreScreen
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.launch

/** The one screen, and the only part of the app that others can start. It reads nothing from the intent that started it. */
class MainActivity : ComponentActivity() {
    private val companion get() = application as CompanionApp
    private val model by viewModels<AppModel> { viewModelFactory { initializer { AppModel(companion.phone) } } }
    private var unlocking: Job? = null
    private var isSeen = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        guardFromOthers()
        // From the first moment, and before anything of Score is on the screen.
        hideFromRecents(true)
        lifecycleScope.launch { model.hidesDetails.collect(::hideFromRecents) }
        // The question comes by itself, once each time the app is locked; after a no the person presses.
        lifecycleScope.launch { model.stage.collect { if (it == Stage.Locked) unlock() } }
        // While the system asked, going away didn't count: whoever isn't back a moment later has left.
        lifecycleScope.launch {
            companion.isAsking.drop(1).collectLatest {
                if (it) return@collectLatest
                delay(BACK_MS)
                if (!isSeen) model.leftScreen()
            }
        }
        stayOnBack()
        val pickers = Pickers(this, model)
        setContent { ScoreScreen(model, pickers, onUnlock = ::unlock) }
    }

    override fun onStart() {
        super.onStart()
        companion.front = this
        isSeen = true
        model.cameToScreen()
    }

    override fun onStop() {
        // Made anew by Android while the person goes on looking: they haven't left.
        isSeen = false
        if (!isChangingConfigurations && !companion.isAsking.value) model.leftScreen()
        super.onStop()
    }

    override fun onDestroy() {
        if (companion.front === this) companion.front = null
        super.onDestroy()
    }

    private fun unlock() {
        if (unlocking?.isActive == true) return
        unlocking = lifecycleScope.launch { if (Finger(this@MainActivity).unlock()) model.unlocked() }
    }

    /** Before Android 12, Back on Home ends the app, and with it what is on its way. The screens' own Back comes before this one. */
    private fun stayOnBack() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) onBackPressedDispatcher.addCallback(this) { moveTaskToBack(true) }
    }

    /** No other app may lie over this one and lead a finger to a button the person doesn't see. */
    private fun guardFromOthers() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) window.setHideOverlayWindows(true)
        window.decorView.filterTouchesWhenObscured = true
    }

    /** The picture in the list of recent apps. Before Android 13 only screenshots as a whole can be switched off. */
    private fun hideFromRecents(isHidden: Boolean) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) setRecentsScreenshotEnabled(!isHidden)
        else if (isHidden) window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        else window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
    }

    private companion object { const val BACK_MS = 1_000L }
}
