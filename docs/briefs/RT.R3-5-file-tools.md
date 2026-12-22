# RT.R3-5 - File tools, run inside the sandbox

Read `RT.R3-0-overview.md` first, then RT-runtime 7.3 (file tools) and 8.1. **Goal:** read, search, write and edit files in the workspace, by a small program inside the sandbox. **The server never opens a workspace file for a tool**: a link made by a command would lead it outside.
**Review: full** (files). **Can start now**, beside 2, 3, 4, 6; only `redactKeys` waits for R2-2 and is handed in until then. Paths are under `apps/server/src/runtimes/score/tools/`.

## Part A: new files

**1. `file-request.ts`**, pure (its types land with task 1 part A):
```ts
export type FileRequest =
  | { op: 'read'; path: string; offset: number; limit: number }     // lines; limit at most 2000
  | { op: 'search'; pattern: string; path: string }                 // at most 200 hits
  | { op: 'write'; path: string; text: string; expect: string | null } // expect: SHA-256 of the file read before; null: must not exist
  | { op: 'stat'; path: string }                                    // exists, bytes, hash
export type FileAnswer = { ok: true; … } | { ok: false; code: FileErrorCode }
export function relativePath(input: string): string | null
```
- `relativePath` uses `parseRelativePath` of `workspace/policy.ts`: relative, no `..`, no NUL; `/workspace/x` is read as `x`. Null: "Use a path inside the workspace."
- `isBlockedName` of the same file decides about names that Score's own workspace page hides (`.env` and the like): read, search and write refuse them with "Score doesn't open this file for an agent." A command in the sandbox can still read it; that is said in Settings, not hidden here.

**2. `file-script.ts`**: the program, as one constant string, run as `sh -c` with a POSIX shell and the tools every Debian or Alpine image has, or as `node -e` when the image has Node (the image's owner decides; the default image does). Choose **one**; prefer Node, since the shell version can't open without following links. The request is one JSON line on stdin, then the raw text; the answer is one JSON line framed by a random word given in the request, then raw bytes. The script is fixed text: no part of a request is ever placed into it.
- Each path is opened one folder at a time with `O_NOFOLLOW`, starting at `/workspace`; a link anywhere in the path is `link`. Only ordinary files (`not_a_file`); opened with `O_NONBLOCK`, so a pipe can't hang it.
- Read: at most 1 MB from the file, whole lines; binary (a NUL in the first 8 KB) is `binary`.
- Search: fixed text, or a pattern with a 5 s limit inside the script; skips `.git`, `node_modules`, links and files over 1 MB.
- Write: a new file beside the old one (`O_EXCL`, same mode), `fsync`, rename; the hash is compared with `expect` right before the rename, else `changed`. Missing folders are made. A hard link count above 1 is refused as `link`.

**3. `file-tools.ts`**: `createFileTools({ sandbox, redactKeys, seen }): ToolRunner` for the four calls. First line `take(allowed)`. The sandbox request gets `runId` and `agentId` from `allowed`. An answer `{ ok: false }` is `state: 'error'`; a write whose sandbox ended by time-out or Stop is `unknown`.
- `edit_file` is read, change, write in two sandbox runs with the hash in between: `old` must occur exactly once; else "The text to replace was found N times." or "… wasn't found."
- `write_file` on an existing file needs that this session read it and that it is unchanged (`seen`: path to hash, per run): "Read this file first." and "This file changed since you read it. Read it again."
- **The `[redacted]` rule (8.1):** count `[redacted]` in the file as it is on disk and in the text to write. More in the new text: refused, "This text holds [redacted] where the file has the real value. Leave that part as it is, with edit_file." For an edit: `new` may not hold more marks than `old`. The count is taken inside the same sandbox run that writes, so the file can't change in between: `expect` guards it.
- Answers show the path, the first and last line number and the bytes; never a path of the machine.

**4. `tool-text.ts`**, pure, used by **every** tool result: `toolText(bytes: Buffer, redactKeys): string`
1. Decode as UTF-8 with replacement characters. 2. `redactKeys` on the whole text. 3. Only then cut: over 65,536 bytes keep the first and last 32 KB on character boundaries, with a line "[… 12345 bytes left out …]" in between.
A key that lies across the cut is already gone. When the sandbox itself cut the output at 1 MB, the last 512 bytes of the kept part are dropped, so half a key can't stay; the line says "at least".

**5. `workspace-rules.ts`**: `readWorkspaceRules(sandbox, …)`: `AGENTS.md` in the workspace's root, by the same script, at most 64 KB, once per turn. It isn't a call by the model, so it needs a permission of its own: the gate offers `allowRulesRead(run)`, which allows exactly this one request. Missing: no text. Unavailable sandbox: no text, and the turn goes on without tools' help; the prompt says "The workspace rules couldn't be read." Task 8 puts it into the prompt.

## Error words
`not_found` "There is no such file." `link` "This path goes through a link, which Score doesn't follow." `not_a_file` "This isn't an ordinary file." `binary` "This file isn't text." `too_big` "This file is larger than 1 MB. Read a part of it with a command." `changed` as above. `denied` "The sandbox may not write here." An answer that isn't framed, or isn't JSON: "The file tool failed.", never its raw output.

## Tests (`apps/server/test/score/files*.test.ts`)
The script runs with the real Node of the test machine, in a temporary folder that stands for `/workspace` (the root folder is a field of the request only in the test build of the runner; show that production always sends `/workspace`). No Docker.
- **13 #14, with real links:** a link as the file, as a folder in the middle, as the workspace's `.git`, to an absolute path, in a circle, and one swapped in between two steps by a loop in the test: nothing outside is read or written. A canary outside keeps its hash.
- **Property (13 #31, second half):** random files with keys planted: read, then write back what the model saw: refused when a mark would be added; accepted text comes back byte for byte.
- **Property:** `toolText` over random bytes, keys at random places and around the cut: no key left, at most 65,536 bytes plus the line, start and end kept, the number of left-out bytes right.
- **Property:** random requests (paths with quotes, `$(`, line breaks, 4096 bytes; text with the framing word) never change the script's text and always give a framed answer.
- Two writes at the same moment: one wins, the other says `changed`. A pipe, a socket, a device, a folder. Exactly 1 MB and one byte more.
- A static test: nothing under `runtimes/score/` imports `node:fs`, but for the files listed with a reason.
- Report the time of a read and a write without the container.

## Invariants
13 #14 (PROPERTY-TESTED; its static half PROVEN (static check)). 13 #31, second half (PROPERTY-TESTED). `R3-5a`: keys are removed before any cut, in every tool result (PROPERTY-TESTED). `R3-5b`: no part of a request becomes part of the script (PROVEN (static check): it is a constant).

## Bugs that could come back
A cut before redaction (`fixed-bugs-2` #91); a private key's tail left after a cut (`fixed-bugs-1` #14); a file read through a symlink or hard link (`fixed-bugs-3` #108, `fixed-bugs-4` #38; the tests of `workspace/policy.ts` stay); a failed write leaving its temporary file (`fixed-bugs-4` #67).

## Out of scope
The sandbox (4), images and PDFs, `SOUL.md`, the workspace page, watching files.

**Done when** the link tests pass with the real script and no server file opens a workspace path for a tool.

**Rules:** the block at the end of `RT.R3-0-overview.md`, word for word.
