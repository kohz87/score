package app.score.companion.ui

import android.Manifest.permission.CAMERA
import android.graphics.Bitmap
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import app.score.companion.scan.PhotoCamera

private val White = Color(0xFFF2F3F7)

/** One picture for a message, over the whole screen. */
@Composable
fun TakePicture(onPicture: (Bitmap) -> Unit, onClose: () -> Unit) {
    val context = LocalContext.current
    var isAllowed by remember { mutableStateOf(context.mayUseCamera) }
    var wasRefused by remember { mutableStateOf(false) }
    var isBroken by remember { mutableStateOf(false) }
    var takes by remember { mutableStateOf(false) }
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {
        isAllowed = it
        wasRefused = !it
    }
    LaunchedEffect(Unit) { if (!isAllowed) ask.launch(CAMERA) }
    Column(Modifier.fillMaxSize().background(Color(0xFF07080B)).windowInsetsPadding(WindowInsets.safeDrawing).padding(12.dp), Arrangement.spacedBy(16.dp)) {
        Row { SignButton(Sign.CLOSE, "Close the camera", onClose, ink = White) }
        Box(Modifier.weight(1f).fillMaxWidth().clip(RoundedCornerShape(28.dp)), Alignment.Center) {
            when {
                isBroken -> MiddleText("The camera didn’t start. Close other apps that use it, then try again.", color = White)
                isAllowed -> PhotoCamera(takes, onPicture, { isBroken = true }, Modifier.fillMaxSize())
                wasRefused -> Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    MiddleText("Without the camera you can’t take a picture here. You can still add one from the phone.", color = White)
                    Button("Open the phone’s settings", { context.openAppSettings(); onClose() }, Modifier.padding(top = 14.dp), ButtonLook.PLAIN, White)
                }
            }
        }
        if (isAllowed && !isBroken) Box(
            Modifier.align(Alignment.CenterHorizontally).padding(bottom = 8.dp).size(76.dp).border(4.dp, White, CircleShape).padding(8.dp).clip(CircleShape)
                .background(if (takes) Color(0xFF6A6D78) else White).clickable(!takes, role = Role.Button) { takes = true }
                .semantics { contentDescription = if (takes) "Taking the picture" else "Take the picture" },
        )
    }
}
