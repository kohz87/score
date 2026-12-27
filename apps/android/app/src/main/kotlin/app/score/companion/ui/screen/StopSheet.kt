package app.score.companion.ui.screen

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import app.score.companion.core.api.lineOf
import app.score.companion.model.Inside
import app.score.companion.ui.Button
import app.score.companion.ui.ButtonLook
import app.score.companion.ui.Empty
import app.score.companion.ui.Nav
import app.score.companion.ui.Presses
import app.score.companion.ui.Sheet
import app.score.companion.ui.Type
import app.score.companion.ui.colors
import app.score.companion.ui.nameOf

/** Asks once, and says what ends and what goes on. It is for the work that stood there when Stop was pressed: another one that began meanwhile is another question. */
@Composable
fun StopSheet(inside: Inside, presses: Presses, nav: Nav) {
    val (agentId, run) = nav.about.split('\n').takeIf { it.size == 2 } ?: return
    val watched = presses.watched(agentId)
    val now = watched.detail
    Sheet("Stop ${nameOf(inside.agents[agentId])}?", nav::close) {
        // Only Score knows that it is over, and only when it says what runs there now.
        when {
            now == null -> return@Sheet Empty("Score hasn’t said how it goes there now, so nothing can be stopped from here. ${watched.trouble.orEmpty()}".trim())
            now.state == "person" -> return@Sheet Empty("Somebody has taken over this screen, so nothing can be stopped from here. The work may go on when they give it back.")
            now.run != run -> return@Sheet Empty("This work has finished already.")
            now.stop == null -> return@Sheet Empty("This one can only be stopped on the web.")
        }
        Column(Modifier.padding(horizontal = 4.dp), Arrangement.spacedBy(6.dp)) {
            now.title?.let { Text(lineOf(it, 200), style = Type.strong) }
            Text("It ends this work now. What it has made so far is kept.", color = colors.muted, style = Type.body)
            now.stop?.next?.let { Text("Then it goes on with the next thing: ${lineOf(it, 200)}", color = colors.muted, style = Type.body) }
        }
        OneOrTwo(
            { Button("Keep going", nav::close, it) }, { Button("Stop it", { nav.close(); presses.stopScreen(agentId, run) }, it, ButtonLook.INK) }, Modifier.padding(top = 14.dp),
        )
    }
}
