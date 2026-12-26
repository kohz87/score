package app.score.companion.ui

import android.Manifest.permission.CAMERA
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import app.score.companion.model.Ended
import app.score.companion.model.LinkStep
import app.score.companion.scan.CameraView

/** The mock-up's first screen. "Type the address instead" isn't there: Score has no way to link without the code. */
@Composable
fun LinkScreen(step: LinkStep, presses: Presses) = Middle {
    when (step) {
        is LinkStep.Ready -> Scan(step.trouble, presses)
        LinkStep.Reaching -> {
            Logo(52.dp)
            MiddleTitle("Reaching your Score")
            MiddleText("If your phone asks for your fingerprint, face or PIN, that makes the key you approve with later.")
            Button("Cancel", presses::cancelLinking, Modifier.padding(top = 22.dp))
        }
        is LinkStep.Number -> {
            Logo(52.dp)
            MiddleTitle("Is this the same number?")
            MiddleText("Score shows it too. If both are the same, press Yes there.")
            Text(
                step.digits, Modifier.padding(vertical = 18.dp).semantics {
                    liveRegion = LiveRegionMode.Polite
                    // One digit after the other, as one compares them.
                    contentDescription = step.digits.filter(Char::isDigit).toList().joinToString(" ")
                },
                style = Type.digits,
            )
            if (!step.approves) MiddleText("This phone can’t ask who holds it, because no screen lock or safe fingerprint is set up. So it can’t approve anything. The rest works.")
            Button("Cancel", presses::cancelLinking, Modifier.padding(top = 22.dp))
        }
    }
    if (step !is LinkStep.Ready) BackHandler(onBack = presses::cancelLinking)
}

private enum class Camera { OFF, ON, NOT_ALLOWED, BROKEN }

@Composable
private fun Scan(trouble: Ended?, presses: Presses) {
    val context = LocalContext.current
    var camera by rememberSaveable { mutableStateOf(Camera.OFF) }
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {
        camera = if (it) Camera.ON else Camera.NOT_ALLOWED
    }
    val start = { if (context.mayUseCamera) camera = Camera.ON else ask.launch(CAMERA) }
    BackHandler(camera == Camera.ON) { camera = Camera.OFF }

    Logo(52.dp)
    MiddleTitle("Link this phone")
    MiddleText("In Score on the web, open Settings, then Devices, and scan the code.", Modifier.padding(bottom = 18.dp))
    if (trouble != null && camera != Camera.ON) {
        MiddleText(trouble.sentence, Modifier.semantics { liveRegion = LiveRegionMode.Polite }, color = colors.bad)
        Details(trouble.details, Modifier.padding(bottom = 10.dp))
    }
    Box(
        Modifier.size(264.dp).clip(RoundedCornerShape(32.dp)).background(Color(0xFF07080B))
            .clickable(camera != Camera.ON, role = Role.Button, onClick = start)
            .semantics { contentDescription = if (camera == Camera.ON) "The camera looks for the code" else "Scan the code" },
        Alignment.Center,
    ) {
        if (camera == Camera.ON) {
            CameraView({ if (presses.scanned(it)) camera = Camera.OFF }, { camera = Camera.BROKEN }, Modifier.fillMaxSize())
        } else {
            Pattern()
        }
        Corners()
    }
    val under = when (camera) {
        Camera.OFF -> "Press the picture. The camera is only used to read this code."
        Camera.ON -> "Hold the phone so that the whole code is in the frame."
        Camera.NOT_ALLOWED -> "Without the camera this phone can’t read the code. No picture is kept or sent."
        Camera.BROKEN -> "The camera didn’t start. Close other apps that use it, then press the picture again."
    }
    MiddleText(under, Modifier.padding(top = 14.dp))
    if (camera == Camera.NOT_ALLOWED) Button("Open the phone’s settings", {
        context.openAppSettings()
        camera = Camera.OFF
    }, Modifier.padding(top = 8.dp))
}

/** The made-up code of the mock-up, in its box of 11. */
@Composable
private fun Pattern() = Canvas(Modifier.size(132.dp)) {
    val unit = size.width / 11
    for ((x, y, w, h) in PATTERN) drawRect(Color(0xFFF2F3F7), Offset(x * unit, y * unit), Size(w * unit, h * unit))
}

private val PATTERN = listOf(
    listOf(0, 0, 3, 3), listOf(8, 0, 3, 3), listOf(0, 8, 3, 3), listOf(4, 0, 1, 2), listOf(6, 1, 1, 2), listOf(4, 3, 2, 1), listOf(0, 4, 2, 1),
    listOf(3, 5, 2, 2), listOf(6, 4, 1, 2), listOf(8, 4, 1, 1), listOf(10, 4, 1, 3), listOf(0, 6, 1, 1), listOf(7, 7, 2, 1), listOf(5, 8, 1, 3),
    listOf(7, 9, 1, 2), listOf(9, 8, 2, 1), listOf(9, 10, 2, 1), listOf(4, 7, 1, 1),
)

/** `.cam::before`: a frame of 3, 22 from the edge, of which only the corners show. */
@Composable
private fun Corners() = Canvas(Modifier.size(220.dp)) {
    val (near, far) = size.width * .24f to size.width * .76f
    for (x in listOf(0f to near, far to size.width)) for (y in listOf(0f to near, far to size.width)) {
        clipRect(x.first, y.first, x.second, y.second) {
            val line = 3.dp.toPx()
            drawRoundRect(Color(0xFF9A8CFF), Offset(line / 2, line / 2), Size(size.width - line, size.height - line), CornerRadius(20.5.dp.toPx()), Stroke(line))
        }
    }
}

@Composable
fun FingerButton(onClick: () -> Unit, modifier: Modifier = Modifier) = Box(
    modifier.size(104.dp).clip(CircleShape).background(colors.violetGround).clickable(role = Role.Button, onClick = onClick)
        .semantics { contentDescription = "Unlock with your fingerprint" },
    Alignment.Center,
) { SignIcon(Sign.FINGER, null, 56.dp, colors.violetInk) }
