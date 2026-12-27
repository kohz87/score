package app.score.companion.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import app.score.companion.BuildConfig
import app.score.companion.core.api.Newest
import app.score.companion.files.Licences
import app.score.companion.model.Getting
import app.score.companion.model.Inside

// What this app is, whether Score has a newer one, and what it is made of.

@Composable
fun ThisApp(inside: Inside, onSheet: (SheetKind) -> Unit) {
    val newest = inside.newest
    if (newest == null) ListRow(false) { TwoLines("The Score app", "Version ${BuildConfig.VERSION_NAME}") }
    else PressRow("A newer Score app is ready", "Version ${newest.version}. This one is ${BuildConfig.VERSION_NAME}", Sign.SAVE) { onSheet(SheetKind.UPDATE) }
    PressRow("Licences", "What this app is made of", Sign.RIGHT, isLast = true) { onSheet(SheetKind.LICENCES) }
}

/** Once behind the bell, and never in its number: it waits for nobody. */
@Composable
fun ToldOfApp(inside: Inside, presses: Presses, nav: Nav) {
    val newest = inside.newest?.takeIf { it.build > inside.toldOfApp } ?: return
    DisposableEffect(newest.build) { onDispose { presses.toldOfApp(newest.build) } }
    Card(Modifier.padding(top = 4.dp), padding = RowsPadding) {
        PressRow("A newer Score app is ready", "Version ${newest.version}. You find it under You › This phone, too", Sign.SAVE, isLast = true) { nav.over(SheetKind.UPDATE) }
    }
}

@Composable
fun UpdateSheet(inside: Inside, presses: Presses, onClose: () -> Unit) = Sheet("A newer Score app", onClose) {
    val newest = inside.newest
    if (newest == null) Empty("This is the newest app that your Score has.") else NewerApp(newest, inside.getting, presses)
}

/** The steps from Score to Android's own installer. The app itself installs nothing, and has no right to. */
@Composable
fun NewerApp(newest: Newest, getting: Getting?, presses: Presses, modifier: Modifier = Modifier) = Column(modifier) {
    val words = when (getting) {
        null, is Getting.Not -> "Your Score has version ${newest.version} for this phone, ${sizeOf(newest.size)}. This one is ${BuildConfig.VERSION_NAME}. Your link and your settings stay."
        Getting.Coming -> "Getting it from your Score…"
        is Getting.Ready -> "It is here, whole, and from whoever made this app. Save it on the phone, for example under Downloads."
        Getting.Saved -> "Saved. Now open the phone’s Files app, find “${fileNameOf(newest)}” and press it. Android asks before it installs; the first time it also asks whether the Files app may do that."
    }
    Card(Modifier.semantics { liveRegion = LiveRegionMode.Polite }) {
        if (getting is Getting.Not) Text(getting.sentence, Modifier.padding(bottom = 8.dp), color = colors.bad, style = Type.body)
        Text(words, style = Type.body)
    }
    val isHere = getting?.file != null
    Button(
        if (isHere) "Save it on the phone" else if (getting == Getting.Saved) "Get it again" else "Get it from Score", { if (isHere) presses.saveApp(newest) else presses.getApp(newest) },
        Modifier.fillMaxWidth().padding(top = 14.dp), if (getting == Getting.Saved) ButtonLook.PLAIN else ButtonLook.INK, isOn = getting != Getting.Coming,
    )
}

fun fileNameOf(newest: Newest) = "Score-${newest.version}.apk"

@Composable
fun LicencesSheet(onClose: () -> Unit) {
    val context = LocalContext.current
    val licences = remember { Licences(context.assets) }
    var open by rememberSaveable { mutableStateOf<String?>(null) }
    LongSheet("Licences", onClose) {
        item("about") {
            Quiet("Score’s app is made with the work of others: ${licences.all.size} parts, each free to use under its licence. Press one to read it.", Modifier.padding(start = 4.dp, bottom = 10.dp))
        }
        for (one in licences.all) {
            item(one.name) {
                ListRow(open == one.name, Modifier.clickable(role = Role.Button) { open = one.name.takeIf { it != open } }.semantics { stateDescription = if (open == one.name) "Open" else "Folded" }) {
                    TwoLines(one.name.substringAfter(':').replace(':', ' '), if (':' in one.name) "${one.licence} · ${one.name.substringBefore(':')}" else one.licence)
                    SignIcon(if (open == one.name) Sign.DOWN else Sign.RIGHT, null, 16.dp, colors.muted)
                }
            }
            if (open == one.name) for (text in one.texts) items(licences.text(text)) {
                Text(it, Modifier.padding(start = 4.dp, end = 4.dp, bottom = 10.dp), color = colors.soft, style = Type.under.copy(fontFamily = FontFamily.Monospace))
            }
        }
    }
}
