package app.score.companion.ui.note

import android.net.Uri
import android.text.TextUtils
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.ExtractedText
import android.view.inputmethod.ExtractedTextRequest
import android.view.inputmethod.InputConnection
import android.view.inputmethod.InputConnectionWrapper
import android.view.inputmethod.SurroundingText
import androidx.annotation.RequiresApi
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.Image
import androidx.compose.foundation.content.MediaType
import androidx.compose.foundation.content.ReceiveContentListener
import androidx.compose.foundation.content.TransferableContent
import androidx.compose.foundation.content.consume
import androidx.compose.foundation.content.contentReceiver
import androidx.compose.foundation.content.hasMediaType
import androidx.compose.foundation.gestures.BringIntoViewSpec
import androidx.compose.foundation.gestures.LocalBringIntoViewSpec
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.InterceptPlatformTextInput
import androidx.compose.ui.platform.PlatformTextInputMethodRequest
import app.score.companion.core.note.NO_WIDTH
import app.score.companion.core.note.after
import app.score.companion.model.OpenNote

/** Who presses into a field wants the caret there; without this the page would jump, to show all of a long field. */
@OptIn(ExperimentalFoundationApi::class)
internal object OnlyTheCaret : BringIntoViewSpec {
    override fun calculateScrollDistance(offset: Float, size: Float, containerSize: Float) = if (size > containerSize / 4) 0f else super.calculateScrollDistance(offset, size, containerSize)
}

/** The keyboard, the clipboard and keys, for all fields of one note. `onPicture`: one that came by the keyboard or the clipboard. */
@OptIn(ExperimentalComposeUiApi::class, ExperimentalFoundationApi::class)
@Composable
internal fun Writable(note: OpenNote, canWrite: Boolean, onPicture: (Uri, Any) -> Unit, content: @Composable ColumnScope.() -> Unit) = InterceptPlatformTextInput({ request, next ->
    next.startInputMethod(object : PlatformTextInputMethodRequest {
        override fun createInputConnection(outAttributes: EditorInfo) = Keyboard(request.createInputConnection(outAttributes), note)
    })
}) {
    val now by rememberUpdatedState(onPicture)
    val receiver = remember {
        object : ReceiveContentListener {
            override fun onReceive(transferableContent: TransferableContent): TransferableContent? {
                if (!transferableContent.hasMediaType(MediaType.Image)) return transferableContent
                return transferableContent.consume { item -> item.uri?.let { now(it, transferableContent); true } ?: false }
            }
        }
    }
    CompositionLocalProvider(LocalBringIntoViewSpec provides OnlyTheCaret) {
        Column(
            Modifier.fillMaxSize().then(if (canWrite) Modifier.contentReceiver(receiver) else Modifier).onPreviewKeyEvent {
                it.type == KeyEventType.KeyDown && (it.key == Key.Backspace || it.key == Key.Delete) && note.overEdge(it.key == Key.Backspace)
            }.windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Bottom + WindowInsetsSides.Horizontal)),
            content = content,
        )
    }
}

/**
 * Between the keyboard and the field, for two things that the field can't:
 * - deleting over its edge or a drawn mark (`overEdge`). A keyboard says that by `deleteSurroundingText` or as a key; keys are caught by the page.
 * - Compose lets a keyboard read the text as it is shown, so with NO_WIDTH in place of some lines' ends and of drawn marks. The keyboard would take the words on both
 *   sides for one, and correct over it. Here it reads a line's end.
 */
private class Keyboard(to: InputConnection, private val note: OpenNote) : InputConnectionWrapper(to, false) {
    private fun read(text: CharSequence?): CharSequence? = if (text == null || NO_WIDTH !in text) text else text.toString().replace(NO_WIDTH, '\n')
    override fun getTextBeforeCursor(n: Int, flags: Int) = read(super.getTextBeforeCursor(n, flags))
    override fun getTextAfterCursor(n: Int, flags: Int) = read(super.getTextAfterCursor(n, flags))
    override fun getSelectedText(flags: Int) = read(super.getSelectedText(flags))
    override fun getExtractedText(request: ExtractedTextRequest?, flags: Int): ExtractedText? = super.getExtractedText(request, flags)?.apply { text = read(text) }
    @RequiresApi(31)
    override fun getSurroundingText(beforeLength: Int, afterLength: Int, flags: Int) = super.getSurroundingText(beforeLength, afterLength, flags)?.run { SurroundingText(read(text)!!, selectionStart, selectionEnd, offset) }
    override fun getCursorCapsMode(reqModes: Int) = getTextBeforeCursor(200, 0)?.let { TextUtils.getCapsMode(it, it.length, reqModes) } ?: 0

    override fun deleteSurroundingText(beforeLength: Int, afterLength: Int) = isOver(beforeLength, afterLength) || super.deleteSurroundingText(beforeLength, afterLength)
    override fun deleteSurroundingTextInCodePoints(beforeLength: Int, afterLength: Int) = isOver(beforeLength, afterLength) || super.deleteSurroundingTextInCodePoints(beforeLength, afterLength)
    private fun isOver(before: Int, after: Int) = (before > 0 && after == 0 && note.overEdge(true)) || (after > 0 && before == 0 && note.overEdge(false))
}
