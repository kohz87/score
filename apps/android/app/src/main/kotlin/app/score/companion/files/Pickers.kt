package app.score.companion.files

import android.content.ActivityNotFoundException
import android.net.Uri
import androidx.activity.ComponentActivity
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts.CreateDocument
import androidx.activity.result.contract.ActivityResultContracts.OpenMultipleDocuments
import androidx.activity.result.contract.ActivityResultContracts.PickMultipleVisualMedia
import androidx.activity.result.contract.ActivityResultContracts.PickVisualMedia
import app.score.companion.core.api.Newest
import app.score.companion.model.AppModel
import app.score.companion.model.ChatKey
import app.score.companion.model.FileAt
import app.score.companion.model.MOST_FILES
import app.score.companion.model.Picked
import app.score.companion.ui.fileNameOf

/**
 * Android's own pickers. They run outside the app and hand over what was picked, so the app needs no right to the phone's files.
 * They belong to the activity and not to a screen: the app may lock while the person picks, and the answer still finds its chat.
 */
class Pickers(private val activity: ComponentActivity, private val model: AppModel) {
    private var chat: ChatKey? = null
    private var note: String? = null
    private var file: FileAt? = null
    private var app: Newest? = null

    private val photos = activity.registerForActivityResult(PickMultipleVisualMedia(MOST_FILES)) { got(it) { n, uri -> activity.contentResolver.photo(uri, n + 1) } }
    private val notePhotos = activity.registerForActivityResult(PickMultipleVisualMedia(MOST_FILES)) { all ->
        val one = note.also { note = null }?.let(model.notes.saving::find)
        when {
            all.isEmpty() -> Unit
            one == null -> model.say("The app was started anew meanwhile. Please pick it again.")
            else -> model.notes.put(one, all.mapIndexed { n, uri -> activity.contentResolver.photo(uri, n + 1, FOR_NOTE) })
        }
    }
    private val files = activity.registerForActivityResult(OpenMultipleDocuments()) { got(it) { _, uri -> activity.contentResolver.file(uri) } }
    private val saved = activity.registerForActivityResult(CreateDocument("application/octet-stream")) { uri ->
        val from = file.also { file = null }
        if (uri != null && from != null) model.files.save(from) { activity.contentResolver.openOutputStream(uri) }
    }

    private val saveApp = activity.registerForActivityResult(CreateDocument("application/vnd.android.package-archive")) { uri ->
        val newest = app.also { app = null }
        if (uri != null) model.updating.save(newest) { activity.contentResolver.openOutputStream(uri) }
    }

    fun photos(key: ChatKey) {
        chat = key
        photos.open(PickVisualMediaRequest(PickVisualMedia.ImageOnly))
    }

    /** `id`: of the note that they go into. */
    fun notePhotos(id: String) {
        note = id
        notePhotos.open(PickVisualMediaRequest(PickVisualMedia.ImageOnly))
    }

    fun files(key: ChatKey) {
        chat = key
        files.open(DOCUMENTS)
    }

    /** Where to and under which name, the person says. */
    fun save(from: FileAt) {
        file = from
        saved.open(nameOf(from.name))
    }

    fun save(newest: Newest) {
        app = newest
        saveApp.open(fileNameOf(newest))
    }

    private fun got(all: List<Uri>, picked: (Int, Uri) -> Picked) {
        val key = chat.also { chat = null }
        when {
            all.isEmpty() -> Unit
            // Android ended the app meanwhile, and nobody knows any more which chat it was for.
            key == null -> model.say("The app was started anew meanwhile. Please pick it again.")
            else -> model.writing.boxes.add(key, all.mapIndexed(picked))
        }
    }

    private fun <T> ActivityResultLauncher<T>.open(what: T) = try {
        launch(what)
    } catch (_: ActivityNotFoundException) {
        model.say("This phone has no app for picking files.")
    }
}
