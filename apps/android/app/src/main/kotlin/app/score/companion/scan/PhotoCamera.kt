package app.score.companion.scan

import android.graphics.Bitmap
import android.graphics.Matrix
import androidx.camera.compose.CameraXViewfinder
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageCapture
import androidx.camera.core.ImageCaptureException
import androidx.camera.core.ImageProxy
import androidx.camera.core.Preview
import androidx.camera.core.SurfaceRequest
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
import java.util.concurrent.Executors
import kotlinx.coroutines.awaitCancellation

/** The camera, to take one picture. It goes from the camera's memory straight into the app's: no file, and nothing in the phone's gallery. */
@Composable
fun PhotoCamera(takes: Boolean, onPicture: (Bitmap) -> Unit, onTrouble: () -> Unit, modifier: Modifier = Modifier) {
    val context = LocalContext.current
    val view = LocalView.current
    val owner = LocalLifecycleOwner.current
    val got by rememberUpdatedState(onPicture)
    val failed by rememberUpdatedState(onTrouble)
    var request by remember { mutableStateOf<SurfaceRequest?>(null) }
    val capture = remember { ImageCapture.Builder().setCaptureMode(ImageCapture.CAPTURE_MODE_MINIMIZE_LATENCY).build() }
    LaunchedEffect(owner) {
        val preview = Preview.Builder().build().apply { setSurfaceProvider { request = it } }
        var provider: ProcessCameraProvider? = null
        try {
            provider = ProcessCameraProvider.awaitInstance(context)
            provider.bindToLifecycle(owner, CameraSelector.DEFAULT_BACK_CAMERA, preview, capture)
            awaitCancellation()
        } catch (_: IllegalArgumentException) {
            failed()
        } catch (_: IllegalStateException) {
            failed()
        } finally {
            provider?.unbind(preview, capture)
        }
    }
    LaunchedEffect(takes) {
        if (!takes) return@LaunchedEffect
        val thread = Executors.newSingleThreadExecutor()
        capture.takePicture(thread, object : ImageCapture.OnImageCapturedCallback() {
            override fun onCaptureSuccess(image: ImageProxy) {
                val picture = image.use { upright(it.toBitmap(), it.imageInfo.rotationDegrees) }
                view.post { got(picture) }
                thread.shutdown()
            }

            override fun onError(exception: ImageCaptureException) {
                view.post { failed() }
                thread.shutdown()
            }
        })
    }
    request?.let { CameraXViewfinder(it, modifier, ImplementationMode.EMBEDDED) }
}

/** The camera gives it as its chip lies, and says how far to turn it. */
private fun upright(picture: Bitmap, degrees: Int): Bitmap =
    if (degrees == 0) picture else Bitmap.createBitmap(picture, 0, 0, picture.width, picture.height, Matrix().apply { postRotate(degrees.toFloat()) }, true)
