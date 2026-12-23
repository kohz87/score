# RT.U4-2 - Folders and files: agent or project, one way

Read `RT.U4-0-overview.md` first, then `workspace/` and `http/workspace.ts`. **Goal:** the tree and the editor work the same on an agent's folder and on a project.
**Size 1.5 h. Review: full** (rights). Starts after 1. Beside 3, 4 and 6. Paths are under `apps/server/src/`.

## Part A: new files

**1. `code/folders.ts`**: `openFolder(ref): { workspace: Workspace, root, name, git, box } | { reason }`.
- `agent:` through `createAgentWorkspaces`; `project:` through `domain/workspaces.ts` and `checkRoot`, with the same policy. A project's path is checked at every opening, not only when it was made.
- `git`: `ok` when `.git` is a plain folder inside the root; a file or a link: `linked`; none: `none`.
- Two refs with one real path are one folder: `key` is the real path's hash, and commands, comments and asks hang on it.
- `root` in every answer; a changed one is 409 `workspace_changed`, as today.

**2. `http/code-files.ts`**: folders, tree, file, entries, move. It calls the functions the agent routes call; no copy of their logic. Read limits, secret names, `If-Match` and 412 with the current `etag` are the same.

**3. `code/changed.ts`**: tells `code.folder.changed` after a write by Score, after a command or Git act in the box, and when an agent's step ended in this folder. At most once a second per folder. No watching of the disk: a folder may have 100,000 files.

## Part B: edits
1. `http/workspace.ts`: what both need moves into a function both call (a pure move; its own commit).
2. `workspace/agent-workspace.ts`: gives the real path's `key`.
3. `domain/workspaces.ts`: `projectFolder(id)`; nothing else.

## Tests (`apps/server/test/code/folders.test.ts`, `files.property.test.ts`)
- **Exhaustive:** each file route on both kinds of folder: equal answers for equal content.
- **Property:** random paths (`..`, links, `.git`, secret names, very long, other normal forms of letters): never outside the root, never a secret, the same verdict as `policy.ts` today.
- **Property:** a person and an agent write one file in any order: no write is lost without a 412 to the later one.
- A project removed or moved while a tab is open: a sentence, and the tab keeps its text.
- The existing tests of `http/workspace.ts` unchanged.
- An unpaired browser: 401 on each.
- Report: time of a tree with 5,000 entries.

## Invariants
`U4-2a`: no route of Code reads or writes outside the folder (PROPERTY-TESTED). `U4-2b`: a save never overwrites a version the person hasn't seen (PROPERTY-TESTED). `U4-2c`: both kinds of folder have one policy (PROVEN (types): one function opens both).

## Bugs that could come back
A draft that lost its etag when switching files (`fixed-bugs-1` #27); guarded reads open to an unpaired browser (NEW JOIN-7, NEW U1-14a).

## Out of scope
Search in all files, uploading, folders outside the known ones.

**Done when** the exhaustive table is green for both kinds.

**Rules:** the block at the end of `RT.U4-0-overview.md`, word for word.
