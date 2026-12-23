# RT.U4-7 - Screens: tree, tabs, editor, terminal

Read `RT.U4-0-overview.md` first, then the prototype: `code.js`, `style.css` (`.codewrap` and after). **Goal:** the left and the middle of the prototype's page, exactly.
**Size 3 h. Review: light.** Starts after 2. Beside 5 and 8, against the contract. New files under `apps/web/src/bold/code/`.

## Files
1. **`CodePage.tsx`**, `code-page.css`: three columns, tree 220px, middle, side 320px; at 1280 the side is 280px, at 1180 the tree 180px, at 900 and under tree and side open as sheets from two buttons (the prototype hides them; without this a phone could open no file). It gives the side a place that 8 fills (`CodeSide`).
2. **`FolderSelect.tsx`**: where the prototype has the name: agents (with `AgentGlyph`), then projects; the branch beside it. The last choice is remembered per browser.
3. **`CodeTree.tsx`**: folders, files, "M" for changed ones; loads a folder when it is opened; arrow keys, Enter, letters. "New file…", "Rename…", "Delete…" in the row's menu, as the workspace page has them.
4. **`tabs-model.ts`** (pure), `CodeTabs.tsx`: open tabs per folder, "●" when not saved, closing one with changes asks. Texts not saved survive a reload (session storage, at most 5 MB; more: a warning before leaving).
5. **`CodeFile.tsx`**: presence bar, "Ask builder about this file" (draft `About <path>: `, left alone if one is there), the editor, comments under it.
6. **`CodeTerminal.tsx`**: 190px, the output, "Commands run in the agent sandbox; risky ones ask first", the field with history (arrow up), "Stop" while it runs, `clear` in the browser only. An ask appears as a card above the field (8's `AskCard`).

## Edits
- `components/CodeEditor.tsx`: optional line marks and "line clicked"; nothing changes for those who don't use them. Ctrl/Cmd+S saves.
- `routes/team/WorkspaceFile.tsx`, `WorkspaceTree.tsx`, `workspace-queries.ts`: the parts both need (drafts, conflict choices, queries by folder) move out into files of their own; a pure move in its own commit. The workspace page of an agent keeps working.

## Behaviour
- **Save** sends the `etag` loaded. 412: "builder changed this file since you opened it." with Compare, "Keep mine", "Take theirs". Nothing is chosen for the person.
- The file changes while a tab is open: no changes of one's own, the new text appears and the place stays; with changes: the bar says so at once, not only at saving.
- Deleted meanwhile: the tab stays with its text, "Save again as a new file".
- Files over the limit, pictures, binary: as in the panel (`file-kind.ts`).
- Read only for a while (box off, folder refused): each place says its own reason.

## Tests
- **Property (`tabs-model`):** random edits, saves, failures, changes by agents, switching of folders: no typed text disappears without a choice of the person.
- The draft of file A is never saved into file B, also when the answer to A comes after switching (`fixed-bugs-1` #27).
- Keyboard from tree to editor to terminal and back; Tab in the editor indents, Escape then Tab leaves.
- 1440, 1280, 1180, 900, 390.

## Invariants
`U4-7a`: typed text is saved, on the screen, or given up by the person (PROPERTY-TESTED). `U4-7b`: a save goes to the file and the folder it was typed for (PROPERTY-TESTED).

## Bugs that could come back
`fixed-bugs-1` #27 and #28; `fixed-bugs-2` #13; NEW e2e-2 (a shortcut alive after leaving).

## Out of scope
Search in all files, two editors side by side, completion.

**Done when** the page beside the prototype differs only where the overview says so.

**Rules:** the block at the end of `RT.U4-0-overview.md`, word for word.
