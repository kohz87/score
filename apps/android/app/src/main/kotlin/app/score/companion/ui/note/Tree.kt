package app.score.companion.ui.note

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.dismiss
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.score.companion.core.api.Notes
import app.score.companion.core.api.Start
import app.score.companion.core.api.folderOf
import app.score.companion.core.api.lineOf
import app.score.companion.core.api.nameOf
import app.score.companion.core.note.Kind
import app.score.companion.model.Inside
import app.score.companion.model.Page
import app.score.companion.model.PageKind
import app.score.companion.ui.Button
import app.score.companion.ui.Empty
import app.score.companion.ui.Face
import app.score.companion.ui.Nav
import app.score.companion.ui.Presses
import app.score.companion.ui.Quiet
import app.score.companion.ui.Sign
import app.score.companion.ui.SignButton
import app.score.companion.ui.SignIcon
import app.score.companion.ui.Type
import app.score.companion.ui.colors

/** One line of the tree: a folder, a note, another file, or an agent whose memory it is. `depth`: how many folders it lies in. */
class TreeRow(val kind: Kind, val key: String, val name: String, val depth: Int, val count: Int = 0, val isOpen: Boolean = false) {
    enum class Kind { FOLDER, NOTE, FILE, AGENT }
}

private const val MEMORY = "Memory"

/** What stands there now. Only an open folder shows what is in it; Memory stands last. */
fun treeOf(all: Notes, open: (String) -> Boolean, isMemory: (String) -> Boolean, nameOfAgent: (String) -> String): List<TreeRow> = buildList {
    val folders = all.folders.filterNot(isMemory).distinct().sortedWith(String.CASE_INSENSITIVE_ORDER.thenBy { it })
    val under = folders.groupBy(::folderOf)
    val notes = all.notes.filterNot { isMemory(it.path) }.groupBy { folderOf(it.path) }
    val files = all.files.filterNot { isMemory(it.path) }.groupBy { folderOf(it.path) }
    val counts = HashMap<String, Int>()
    for ((folder, items) in notes) {
        var at = folder
        while (at.isNotEmpty()) { counts.merge(at, items.size, Int::plus); at = folderOf(at) }
    }
    fun put(folder: String, depth: Int) {
        for (one in under[folder].orEmpty()) {
            if (one.isEmpty() || one == folder) continue
            add(TreeRow(TreeRow.Kind.FOLDER, one, one.substringAfterLast('/'), depth, counts[one] ?: 0, open(one)))
            if (open(one)) put(one, depth + 1)
        }
        notes[folder].orEmpty().sortedBy { it.title.lowercase() }.forEach { add(TreeRow(TreeRow.Kind.NOTE, it.path, it.title.ifBlank { nameOf(it.path) }, depth)) }
        files[folder].orEmpty().sortedBy { it.path.lowercase() }.forEach { add(TreeRow(TreeRow.Kind.FILE, it.path, it.path.substringAfterLast('/'), depth)) }
    }
    put("", 0)
    if (all.memory.isNotEmpty()) {
        add(TreeRow(TreeRow.Kind.FOLDER, MEMORY, MEMORY, 0, all.memory.size, open(MEMORY)))
        if (open(MEMORY)) all.memory.forEach { add(TreeRow(TreeRow.Kind.AGENT, it.agentId, nameOfAgent(it.agentId), 1)) }
    }
}

/** `.tr0` and `.tr1`. `now`: the note that is open. */
fun LazyListScope.tree(rows: List<TreeRow>, inside: Inside, now: String?, onFolder: (TreeRow) -> Unit, onNote: (String) -> Unit, onAgent: (String) -> Unit) =
    items(rows, { "${it.kind} ${it.key}" }) { row ->
        Row(Modifier.fillMaxWidth().height(IntrinsicSize.Min)) {
            repeat(row.depth) {
                Box(Modifier.padding(start = 13.dp).width(1.dp).fillMaxHeight().background(colors.line))
                Spacer(Modifier.width(10.dp))
            }
            if (row.kind == TreeRow.Kind.FOLDER) FolderRow(row) { onFolder(row) } else LeafRow(row, inside, row.key == now, when (row.kind) {
                TreeRow.Kind.NOTE -> { { onNote(row.key) } }
                TreeRow.Kind.AGENT -> { { onAgent(row.key) } }
                else -> null
            })
        }
    }

@Composable
private fun FolderRow(row: TreeRow, onClick: () -> Unit) = Row(
    Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).clickable(role = Role.Button, onClick = onClick)
        .semantics(mergeDescendants = true) { stateDescription = if (row.isOpen) "Open" else "Closed" }.heightIn(min = 48.dp).padding(horizontal = 6.dp, vertical = 6.dp),
    Arrangement.spacedBy(8.dp), Alignment.CenterVertically,
) {
    val turn by animateFloatAsState(if (row.isOpen) 90f else 0f, label = "fold")
    Box(Modifier.rotate(turn)) { SignIcon(Sign.RIGHT, null, 16.dp) }
    Text(lineOf(row.name, 200), Modifier.weight(1f), style = Type.input.copy(fontWeight = FontWeight.SemiBold))
    Text("${row.count}", color = colors.muted, style = Type.muted)
}

@Composable
private fun LeafRow(row: TreeRow, inside: Inside, isNow: Boolean, onClick: (() -> Unit)?) = Row(
    Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(if (isNow) colors.violetGround else Color.Transparent)
        .then(if (onClick == null) Modifier else Modifier.clickable(role = Role.Button, onClick = onClick)).semantics(mergeDescendants = true) { }
        .heightIn(min = 48.dp).padding(horizontal = 12.dp, vertical = 6.dp),
    Arrangement.spacedBy(10.dp), Alignment.CenterVertically,
) {
    if (row.kind == TreeRow.Kind.AGENT) Face(inside.agents[row.key], 24.dp)
    Column(Modifier.weight(1f)) {
        Text(
            lineOf(row.name, 200), color = if (isNow) colors.violetInk else if (onClick == null) colors.muted else colors.soft, style = Type.input.copy(fontWeight = if (isNow) FontWeight.SemiBold else FontWeight.Normal),
            maxLines = if (LocalDensity.current.fontScale < 1.3f) 1 else 3, overflow = TextOverflow.Ellipsis,
        )
        if (row.kind == TreeRow.Kind.FILE) Quiet("Opens on the web")
    }
}

/** The page's folders and notes from the left, over the note. */
@Composable
fun FilesDrawer(inside: Inside, presses: Presses, nav: Nav) {
    val notes = presses.notes
    val now = notes.saving.find(nav.page?.about.orEmpty())?.draft?.path
    LaunchedEffect(now) { var at = now?.let(::folderOf).orEmpty(); while (at.isNotEmpty()) { notes.open[at] = true; at = folderOf(at) } }
    Box(Modifier.fillMaxSize()) {
        Box(Modifier.fillMaxSize().background(Color(5, 8, 9, 140)).clickable(remember { MutableInteractionSource() }, null, onClick = nav::close).semantics { contentDescription = "Close" })
        val shape = RoundedCornerShape(topEnd = 28.dp, bottomEnd = 28.dp)
        Column(
            Modifier.width(300.dp).fillMaxHeight().clip(shape).background(colors.card).pointerInput(Unit) { detectTapGestures { } }
                .semantics { paneTitle = "Files"; dismiss { nav.close(); true } }.windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Start + WindowInsetsSides.Vertical)),
        ) {
            Row(Modifier.fillMaxWidth().padding(start = 16.dp, top = 10.dp, end = 12.dp, bottom = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                Text("Files", Modifier.weight(1f).semantics { heading() }, style = Type.place)
                SignButton(Sign.PLUS, "New note", { nav.page(Page(PageKind.QUICK_NOTE)) })
            }
            LazyColumn(Modifier.weight(1f), contentPadding = PaddingValues(start = 12.dp, end = 12.dp, bottom = 20.dp)) {
                val all = notes.all
                if (all == null) item("none") { Empty(notes.trouble ?: "Asking Score…") }
                else tree(rowsOf(notes, inside), inside, now, { notes.open[it.key] = !it.isOpen }, { nav.page(Page(PageKind.NOTE, it)) }) { nav.page(Page(PageKind.MEMORY, it)) }
            }
        }
    }
}

internal fun rowsOf(notes: app.score.companion.model.Notes, inside: Inside): List<TreeRow> =
    notes.all?.let { all -> treeOf(all, { notes.open[it] == true }, notes::isOfMemory) { lineOf(inside.agents[it]?.name ?: it, 60) } }.orEmpty()
