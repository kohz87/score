package app.score.companion

import android.Manifest.permission.RECORD_AUDIO
import android.os.Build
import android.os.Bundle
import android.speech.SpeechRecognizer
import androidx.activity.ComponentActivity
import androidx.compose.foundation.text.input.setTextAndPlaceCursorAtEnd
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import app.score.companion.ui.Nav
import app.score.companion.ui.Places
import app.score.companion.ui.ScoreLook
import app.score.companion.voice.canHear
import app.score.companion.voice.spoken
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowSpeechRecognizer
import org.robolectric.util.ReflectionHelpers

@RunWith(RobolectricTestRunner::class)
@Config(application = android.app.Application::class)
class DictationTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()
    private val pressed = Pressed()
    private val real = Build.VERSION.SDK_INT
    private val box get() = pressed.draft(MadeUp.main).text

    @After
    fun back() {
        ReflectionHelpers.setStaticField(Build.VERSION::class.java, "SDK_INT", real)
        ShadowSpeechRecognizer.reset()
    }

    private fun show() = compose.setContent { ScoreLook(true) { Places(MadeUp.inside, pressed, MadeUp.now, Nav()) } }
    private val button get() = compose.onNodeWithContentDescription("Speak instead of typing")
    private fun heard(words: String) = Bundle().apply { putStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION, arrayListOf(words)) }

    @Test
    fun `no microphone on Android 10 and 11, which have no recogniser of the phone itself`() {
        ShadowSpeechRecognizer.setIsOnDeviceRecognitionAvailable(true)
        assertTrue(compose.activity.canHear())
        for (old in listOf(29, 30)) {
            ReflectionHelpers.setStaticField(Build.VERSION::class.java, "SDK_INT", old)
            assertFalse(compose.activity.canHear())
        }
    }

    @Test
    fun `no microphone on a phone without a recogniser of its own`() {
        ShadowSpeechRecognizer.setIsOnDeviceRecognitionAvailable(false)
        show()
        button.assertDoesNotExist()
    }

    @Test
    fun `it asks when it is first pressed, and says what a no means`() {
        ShadowSpeechRecognizer.setIsOnDeviceRecognitionAvailable(true)
        show()
        assertEquals(null, shadowOf(compose.activity).lastRequestedPermission)
        button.performClick()
        compose.waitForIdle()
        val asked = shadowOf(compose.activity).lastRequestedPermission
        assertEquals(listOf(RECORD_AUDIO), asked.requestedPermissions.toList())
        @Suppress("DEPRECATION") // Android's own way to answer.
        compose.runOnUiThread { compose.activity.onRequestPermissionsResult(asked.requestCode, asked.requestedPermissions, intArrayOf(-1)) }
        compose.onNodeWithText("Without the microphone you can’t speak here", substring = true).assertExists()
    }

    @Test
    fun `what is said stands behind what was there, and is never sent by itself`() {
        shadowOf(compose.activity.application).grantPermissions(RECORD_AUDIO)
        ShadowSpeechRecognizer.setIsOnDeviceRecognitionAvailable(true)
        show()
        compose.runOnIdle { box.setTextAndPlaceCursorAtEnd("Dear lead,") }
        button.performClick()
        compose.onNodeWithText("Speak now. Uses your phone’s own speech recognition.").assertExists()
        val ear = shadowOf(ShadowSpeechRecognizer.getLatestSpeechRecognizer())
        compose.runOnIdle { ear.triggerOnPartialResults(heard("please")) }
        compose.runOnIdle { ear.triggerOnPartialResults(heard("please check")) }
        compose.runOnIdle { ear.triggerOnResults(heard("please check it")) }
        compose.runOnIdle { assertEquals("Dear lead, please check it", box.text.toString()) }
        assertTrue(pressed.byFinger.isEmpty())
        button.assertExists()
    }

    @Test
    fun `sent or typed over meanwhile, late words don't come back`() {
        shadowOf(compose.activity.application).grantPermissions(RECORD_AUDIO)
        ShadowSpeechRecognizer.setIsOnDeviceRecognitionAvailable(true)
        show()
        button.performClick()
        val ear = shadowOf(ShadowSpeechRecognizer.getLatestSpeechRecognizer())
        compose.runOnIdle { ear.triggerOnPartialResults(heard("one")) }
        compose.runOnIdle { box.setTextAndPlaceCursorAtEnd("my own") }
        compose.runOnIdle { ear.triggerOnPartialResults(heard("one two")) }
        compose.runOnIdle { assertEquals("my own", box.text.toString()) }
        button.assertExists()
    }

    @Test
    fun `a language that isn't there yet is offered, and loaded only by a press`() {
        shadowOf(compose.activity.application).grantPermissions(RECORD_AUDIO)
        ShadowSpeechRecognizer.setIsOnDeviceRecognitionAvailable(true)
        show()
        button.performClick()
        val ear = shadowOf(ShadowSpeechRecognizer.getLatestSpeechRecognizer())
        compose.runOnIdle { ear.triggerOnError(SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE) }
        compose.onNodeWithText("Load it").performClick()
        compose.onNodeWithText("Your phone loads the language", substring = true).assertExists()
        compose.onNodeWithText("Load it").assertDoesNotExist()
        button.performClick()
        compose.runOnIdle { shadowOf(ShadowSpeechRecognizer.getLatestSpeechRecognizer()).triggerOnError(SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED) }
        compose.onNodeWithText("Load it").assertDoesNotExist()
    }

    @Test
    fun `heard words join with one space`() {
        assertEquals("a b", spoken("a", " b "))
        assertEquals("a b", spoken("a ", "b"))
        assertEquals("b", spoken("", "b"))
        assertEquals("a", spoken("a", " "))
    }
}
