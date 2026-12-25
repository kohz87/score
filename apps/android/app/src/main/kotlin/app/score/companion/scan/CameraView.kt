package app.score.companion.scan

import android.util.Size
import androidx.camera.compose.CameraXViewfinder
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageProxy
import androidx.camera.core.Preview
import androidx.camera.core.SurfaceRequest
import androidx.camera.core.resolutionselector.ResolutionSelector
import androidx.camera.core.resolutionselector.ResolutionStrategy
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.lifecycle.awaitInstance
import androidx.camera.viewfinder.core.ImplementationMode
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.lifecycle.compose.LocalLifecycleOwner
import app.score.companion.core.link.QrCode
import java.util.concurrent.Executors
import kotlinx.coroutines.awaitCancellation

/** The camera's picture, read on the phone for a QR code. No picture is stored or sent. `onText` runs on the screen's thread. */
@Composable
fun CameraView(onText: (String) -> Unit, onTrouble: () -> Unit, modifier: Modifier = Modifier) {
    val context = LocalContext.current
    val view = LocalView.current
    val owner = LocalLifecycleOwner.current
    val heard by rememberUpdatedState(onText)
    val failed by rememberUpdatedState(onTrouble)
    var request by remember { mutableStateOf<SurfaceRequest?>(null) }
    LaunchedEffect(owner) {
        val thread = Executors.newSingleThreadExecutor()
        val preview = Preview.Builder().build().apply { setSurfaceProvider { request = it } }
        val size = ResolutionSelector.Builder()
            .setResolutionStrategy(ResolutionStrategy(Size(1280, 720), ResolutionStrategy.FALLBACK_RULE_CLOSEST_HIGHER_THEN_LOWER))
            .build()
        val pictures = ImageAnalysis.Builder().setResolutionSelector(size).build()
        val codes = QrCode()
        pictures.setAnalyzer(thread) { picture -> picture.use { codes.read(it) }?.let { text -> view.post { heard(text) } } }
        var provider: ProcessCameraProvider? = null
        try {
            provider = ProcessCameraProvider.awaitInstance(context)
            provider.bindToLifecycle(owner, CameraSelector.DEFAULT_BACK_CAMERA, preview, pictures)
            awaitCancellation()
        } catch (_: IllegalArgumentException) {
            // No camera on the back.
            failed()
        } catch (_: IllegalStateException) {
            failed()
        } finally {
            provider?.unbind(preview, pictures)
            thread.shutdown()
        }
    }
    // Drawn into the screen like everything else. By default it is a window of its own, which has no round corners.
    request?.let { CameraXViewfinder(it, modifier, ImplementationMode.EMBEDDED) }
}

/** The first plane is the brightness, one byte a dot. */
private fun QrCode.read(picture: ImageProxy): String? {
    val plane = picture.planes[0]
    val bytes = ByteArray(plane.buffer.remaining()).also(plane.buffer::get)
    return find(bytes, plane.rowStride, picture.width, picture.height)
}
