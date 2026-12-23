# RT.U4-4 - Git in the box

Read `RT.U4-0-overview.md` first, then `workspace/git.ts`. **Goal:** status, diff, stage, commit, switch, discard and history of a folder that agents write, without one program of that folder starting on the computer.
**Size 2.5 h. Review: full** (hostile output). Starts after 1. Beside 2, 3 and 6. New files under `apps/server/src/code/git/`.

## Files

**1. `git-args.ts`**, pure: the only place that writes Git's arguments. Always in front: `-c core.hooksPath=/dev/null -c core.fsmonitor=false -c core.pager=cat -c safe.directory=* -c submodule.recurse=false -c protocol.allow=never -c commit.gpgSign=false`, `--no-optional-locks` for reading, and an environment with `GIT_CONFIG_NOSYSTEM=1`, `GIT_TERMINAL_PROMPT=0`, `GIT_EDITOR=true`. Paths always after `--` and with `--literal-pathspecs`; a branch or an id always checked (`refs.ts`) and never at a place where `-x` is an option. (Task 5 takes a bundle into the folder with `protocol.file.allow=always` for that one command; it asks this file for it.)

**2. `git-run.ts`**: runs a list of these commands in **one** box start, with a random mark between the answers, `-z` output, at most 30 seconds. It uses the runner of the box directly with an argument list; no text of the person becomes shell text.

**3. `refs.ts`**, pure: `isBranch` (Git's own rules for names, no leading `-`, at most 200 characters), `isId` (40 or 64 hex digits).

**4. `git-read.ts`**, with `git-parse.ts` (pure, zod): `GitState` in one start: `status --porcelain=v2 -z --branch`, `branch`, `log -50`, the remote's address as text. Diffs with `--no-ext-diff --no-textconv`, at most 400 KB; more: "Too large to show here."

**5. `git-write.ts`**

| Act | How |
|---|---|
| stage, unstage | chosen paths; unborn branch included |
| commit | the message through standard input; name and e-mail through `-c user.name`, `-c user.email` from the person's setting; answers with the new id |
| switch | only without unsaved tabs and only if Git itself agrees; never with force. New branch from here: yes |
| discard | first a copy of the changes is stored as a patch of Score's (7 days, "Undo"), then `restore`; a new file goes into the same copy before it is removed |

- Before each write the state the person saw is compared (`HEAD` and the entry of the path). Changed since: 409, "builder changed this since. Look again."
- An `index.lock` in the way: one retry after a second, then "Git is busy in this folder." Score never deletes a lock.
- During an agent's run writing is allowed; the page says "builder is working in this folder."

**6. `http/code-git.ts`**: the routes.

"Ask builder to write the message": an ordinary message to the agent's Direct chat with the staged diff's names, and a button "Use as commit message" at the answer (8). No new model call.

## Tests (`apps/server/test/code/git/*.test.ts`)
Real Git on folders made by the test, through a stand-in runner that starts Git with this file's arguments and environment **inside the test's own folder** (no Docker).
- **Traps**, each with a program that would leave a mark file: hooks of every kind, `core.hooksPath`, `fsmonitor`, `sshCommand`, `pager`, `editor`, `gpg.program`, `alias`, `include`, `filter` with `.gitattributes`, `textconv`, external diff, submodule with a hook. Which of them leave a mark is written down: these would run in the box, so the box is the wall and the arguments are the second one.
- **Property:** random file names (line breaks, quotes, `-rf`, other bytes than UTF-8): the parser gives back exactly what Git has, or says "name can't be shown".
- **Property:** random stage, unstage, commit and discard beside an agent's writes: no text is lost that isn't in a commit, in the folder or in the copy for Undo.
- Static check: outside `code/git/` and `workspace/git.ts` nothing writes Git arguments; and nothing here starts a process.
- Report: time of `GitState` with a scripted box and, by the lead in 9, with a real one.

## Invariants
`U4-4a`: Git on a folder runs in the box only, but for today's `gitStatus` (PROVEN (static check)). `U4-4b`: a name or path is never read as an option (PROPERTY-TESTED). `U4-4c`: discard can be taken back for 7 days (PROPERTY-TESTED).

## Bugs that could come back
R3-4h (hooks an agent leaves run at the person's next commit): in Code this is its fix.

## Out of scope
Merge, rebase, stash, tags, parts of a file; push and pull (5).

**Done when** the traps are listed with their results and the properties hold.

**Rules:** the block at the end of `RT.U4-0-overview.md`, word for word.
