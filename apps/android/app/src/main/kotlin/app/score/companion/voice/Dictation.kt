package app.score.companion.voice

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.setTextAndPlaceCursorAtEnd
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import app.score.companion.ui.mayUseMicrophone

/**
 * Whether Android has a recogniser that is said to work on the phone itself. Only Android 12 and newer have such a one: before, an app
 * could merely ask for it, and some phones sent the voice away all the same. So there is no microphone on Android 10 and 11, and none
 * without it. What that recogniser really does is up to the phone's maker; the app can't see it, and promises nothing for it.
 */
fun Context.canHear(): Boolean = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && SpeechRecognizer.isOnDeviceRecognitionAvailable(this)

/** What stands in the box while somebody speaks: what was there before, and behind it what was heard. */
fun spoken(before: String, heard: String): String = when {
    heard.isBlank() -> before
    before.isBlank() -> heard.trim()
    before.last().isWhitespace() -> before + heard.trim()
    else -> "$before ${heard.trim()}"
}

/** Writes down what is said. The words go into the box, where the person reads and sends them; nothing is sent by itself. */
@Stable
class Dictation(private val context: Context, private val ask: () -> Unit) {
    var isOn by mutableStateOf(false)
        private set
    var says by mutableStateOf<String?>(null)
        private set
    /** The phone has it for this language, but not yet on it. The person decides, for it is a large download. */
    var canLoad by mutableStateOf(false)
        private set
    private var recognizer: SpeechRecognizer? = null
    private var box: TextFieldState? = null
    private var before = ""
    /** What the box held when we last wrote into it. */
    private var last = ""

    fun isOnFor(into: TextFieldState) = isOn && box === into

    fun press(into: TextFieldState) {
        if (isOnFor(into)) return stop()
        if (isOn) stop()
        box = into
        if (context.mayUseMicrophone) start() else ask()
    }

    fun answered(isAllowed: Boolean) {
        if (isAllowed) start() else says = "Without the microphone you can’t speak here. You can allow it in the phone’s settings."
    }

    /** Never the other one, which may send the voice to a server. */
    @SuppressLint("MissingPermission")
    private fun start() {
        val into = box ?: return
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S || !context.canHear()) return
        end()
        before = into.text.toString()
        last = before
        recognizer = SpeechRecognizer.createOnDeviceSpeechRecognizer(context).apply {
            setRecognitionListener(Listener())
            startListening(wish())
        }
        isOn = true
        says = "Speak now. Uses your phone’s own speech recognition."
    }

    private fun wish() = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
        .putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true).putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)

    /** Android asks the person itself, and loads it by itself. */
    fun load() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU || !context.canHear()) return
        SpeechRecognizer.createOnDeviceSpeechRecognizer(context).run {
            triggerModelDownload(wish())
            destroy()
        }
        canLoad = false
        says = "Your phone loads the language. Try the microphone again in a few minutes."
    }

    /** What was heard until now stays. */
    fun stop() {
        end()
        says = null
    }

    private fun end() {
        recognizer?.destroy()
        recognizer = null
        isOn = false
        canLoad = false
    }

    private fun heard(results: Bundle?) {
        val words = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull() ?: return
        val into = box ?: return
        // Somebody types meanwhile: what they write is worth more than what was heard.
        if (into.text.toString() != last) return stop()
        last = spoken(before, words)
        into.setTextAndPlaceCursorAtEnd(last)
    }

    private inner class Listener : RecognitionListener {
        override fun onPartialResults(results: Bundle?) = heard(results)
        override fun onResults(results: Bundle?) {
            heard(results)
            stop()
        }

        override fun onError(error: Int) {
            end()
            canLoad = error == SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE && Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
            says = when (error) {
                SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> "Nothing was heard. Press the microphone and speak again."
                SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE -> "This phone doesn’t have your language for speaking yet." + if (canLoad) "" else " Its settings may have it to download."
                SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED -> "This phone can’t write down your language by itself."
                else -> "The phone stopped listening. Press the microphone to try again."
            }
        }

        override fun onReadyForSpeech(params: Bundle?) = Unit
        override fun onBeginningOfSpeech() = Unit
        override fun onRmsChanged(rmsdB: Float) = Unit
        override fun onBufferReceived(buffer: ByteArray?) = Unit
        override fun onEndOfSpeech() = Unit
        override fun onEvent(eventType: Int, params: Bundle?) = Unit
    }
}

/** Null: this phone can't do it by itself, so there is nothing to press. It ends when the box, or the app, leaves the screen. */
@Composable
fun rememberDictation(): Dictation? {
    val context = LocalContext.current
    val can = remember(context) { context.canHear() }
    if (!can) return null
    var asked by remember { mutableStateOf<Dictation?>(null) }
    val launcher = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { asked?.answered(it) }
    val dictation = remember(context) { Dictation(context) { launcher.launch(Manifest.permission.RECORD_AUDIO) } }
    asked = dictation
    val owner = LocalLifecycleOwner.current
    DisposableEffect(owner, dictation) {
        val leaving = LifecycleEventObserver { _, event -> if (event == Lifecycle.Event.ON_STOP) dictation.stop() }
        owner.lifecycle.addObserver(leaving)
        onDispose {
            owner.lifecycle.removeObserver(leaving)
            dictation.stop()
        }
    }
    return dictation
}
