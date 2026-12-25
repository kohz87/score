package app.score.companion.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import app.score.companion.core.api.PhoneSettings
import app.score.companion.model.AppModel
import app.score.companion.model.Inside
import app.score.companion.model.Stage
import java.time.LocalDateTime

/** What a press on the screen can do. The screens know the model by this alone. */
interface Presses {
    fun scanned(text: String): Boolean
    fun cancelLinking()
    fun unlock()
    fun again()
    fun linkAgain()
    fun change(what: (PhoneSettings) -> PhoneSettings)
    fun lockAfter(minutes: Int)
    fun unlink()
}

@Composable
fun ScoreScreen(model: AppModel, onUnlock: () -> Unit) {
    val stage by model.stage.collectAsState()
    val inside by model.inside.collectAsState()
    val presses = object : Presses {
        override fun scanned(text: String) = model.scanned(text)
        override fun cancelLinking() = model.cancelLinking()
        override fun unlock() = onUnlock()
        override fun again() = model.again()
        override fun linkAgain() = model.linkAgain()
        override fun change(what: (PhoneSettings) -> PhoneSettings) = model.change(what)
        override fun lockAfter(minutes: Int) = model.lockAfter(minutes)
        override fun unlink() = model.unlink()
    }
    ScoreLook { Everything(stage, inside, presses) }
}

@Composable
fun Everything(stage: Stage, inside: Inside, presses: Presses, now: LocalDateTime = LocalDateTime.now()) {
    Box(Modifier.fillMaxSize().background(colors.ground)) {
        when (stage) {
            Stage.Opening -> Unit
            is Stage.Linking -> LinkScreen(stage.step, presses)
            Stage.Locked -> LockScreen(presses::unlock)
            Stage.Inside -> Places(inside, presses, now)
            Stage.Removed -> Middle {
                Logo(52.dp)
                MiddleTitle("This phone was removed")
                MiddleText("Somebody removed it in Score. It keeps nothing of Score any more.")
                Button("Link it again", presses::linkAgain, Modifier.padding(top = 14.dp), ButtonLook.INK)
            }
            is Stage.TooOld -> Middle {
                Logo(52.dp)
                MiddleTitle("This app is too old")
                MiddleText(stage.message)
                Button("Try again", presses::again, Modifier.padding(top = 14.dp))
            }
        }
    }
}

@Composable
private fun LockScreen(onUnlock: () -> Unit) = Middle {
    Logo(56.dp)
    MiddleTitle("Score")
    MiddleText("Linked to your server at home")
    FingerButton(onUnlock, Modifier.padding(top = 96.dp))
    MiddleText("Touch to unlock", Modifier.padding(top = 12.dp))
}

/** `.tst` */
@Composable
fun Notice(sentence: String, modifier: Modifier = Modifier) = Text(
    sentence,
    modifier.fillMaxWidth().padding(16.dp).background(colors.ink, RoundedCornerShape(16.dp)).padding(horizontal = 16.dp, vertical = 12.dp)
        .semantics { liveRegion = LiveRegionMode.Polite },
    color = colors.ground, style = Type.body.copy(fontWeight = FontWeight.Medium),
)
