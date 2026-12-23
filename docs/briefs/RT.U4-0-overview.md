# RT.U4-0 - Overview: Code

**Goal:** a person reads, changes, commits and reviews the files an agent works on, next to the agent, and nothing an agent left in that folder can harm the computer or its keys.
**Read first:** `docs/design/v2/prototype/code.js` and `chat.js` ("Open in Code"); `docs/design/v2/README.md`; `docs/briefs/RT.U1-0-overview.md`, `RT.R3-0-overview.md`, `RT.R3-4`, `RT.R3-14-local-shell.md`; RT-runtime 7; AGENTS.md; CLAUDE.md; DECISIONS 158, 189-198.
**Words:** _folder_: an agent's workspace or a project (`/api/workspaces`). _Box_: the Docker sandbox agents' commands run in (no network, sees only the folder). _Clean copy_: a bare Git repository of Score's own, outside every folder, whose settings only Score writes. _Ask_: a question to the person before a push, a pull or a risky command.
**The idea:** the folder is written by agents, so **nothing in it is trusted**. Reading and writing files goes through `workspace/` as today. Every Git command on it and every typed command runs in the box. Only push and pull need the network and the person's sign-in; they run in the clean copy, which has never seen the folder's settings or hooks.

## What the person sees when it is done
- "Code" in the rail: the prototype's page. Above the tree one can choose the folder.
- Tabs, an editor that saves, and a clear choice when an agent changed the file meanwhile. "builder is in this file · line 6".
- A comment on a line reaches the agent in its chat; its answer stands under the line.
- Git: branch, changes, stage, commit, history, Review. Pull and Push only by the person, with a card each time that names the address, the branch and the commits.
- A terminal whose commands run where the agent's do. Risky ones ask first.

## New danger, and what stops it
| Danger | What stops it |
|---|---|
| **Hooks** in `.git/hooks` or set by `core.hooksPath` | Git runs in the box, with `core.hooksPath=/dev/null`; the clean copy has none |
| **Settings that start programs**: `core.sshCommand`, `core.fsmonitor`, `core.pager`, `core.editor`, `credential.helper`, `filter.*`, `diff.*.textconv`, `gpg.program`, `alias.*`, `include.path`, and `.gitattributes` that call them | they may run, but only in the box: no network, no key, nothing but the folder. The folder's settings are never copied to the clean copy |
| **An address that isn't the one shown** (`url.*.insteadOf`, `pushurl`, a changed remote) | the address is stored by Score when the person confirms it; another one in the folder is shown and asked anew. Only `https` and `ssh` |
| **Submodules** pointing elsewhere, or named so that they write outside | never followed, neither in the box nor in the clean copy; shown as a line "submodule" |
| **Links out of the folder**, `.git` as a link or a file | `workspace/policy.ts` as today; a `.git` that isn't a plain folder: no Git here, with a sentence |
| **A hostile commit** (broken objects, paths like `.git/hooks/x`, 10 GB) | taken over with `fsckObjects`, a size limit, and never checked out outside the box |
| **Other commits than the ones on the card** | the push names the exact id: `<id>:refs/heads/<branch>`; no force |
| **Keys in the commits** | names and contents of the new commits are searched; a hit is on the card, and the button says "Push anyway" |
| **Output with control codes** in terminal, file names, commit texts | shown as plain text; codes are taken out |
| **A page that types for the person** | paired browser and this computer's person only; an ask has a digest and one answer |

An agent never pushes, pulls or answers an ask: it has no tool for it, and its box has no network.

## Tasks
| Task | Owns | Who | Size | Review, and why | Starts after |
|---|---|---|---|---|---|
| 1 Foundation | Contract, migration, box for a person | Lead | 1.5 h | full: migration, sandbox | RT.R6-6 merged |
| 2 Folders and files | Agent or project, one way | Agent | 1.5 h | full: rights | 1 |
| 3 Commands and asks | Terminal lines, the ask | Agent | 2.5 h | full: starts commands | 1 |
| 4 Git in the box | Status to commit | Agent | 2.5 h | full: hostile output | 1 |
| 5 Push and pull | The clean copy | Lead | 2.5 h | full: keys, network | 3, 4 |
| 6 Comments, presence, review | What reaches the agent | Agent | 2 h | full: stored data | 1 |
| 7 Screens: files and terminal | Left and middle | Agent | 3 h | light | 2 |
| 8 Screens: Git and Review | Right side, cards | Agent | 2.5 h | full: protected surface | 3, 4, 6; beside 7 |
| 9 Join | Wiring, sample, e2e, live | Lead | 2 h | full: all of it | 5-8 |

**Side by side:** 2, 3, 4 and 6; then 5, 7 and 8. **Critical path:** 1, 3 or 4, 5, 9: 8.5 h; with the screens 1, 4, 8, 9 the same.
**Reviews, by a fresh Opus 5.6 session after the fixes:** A = 1-4; B = 5 alone; C = 6-9.

## Who touches which existing file
A path appears once. `docs/CODEMAP.md`, the two ledgers and the counts in the static checks: **coders report the lines, the lead adds them.**

| File (under `apps/server/src/` unless it says more) | Task |
|---|---|
| `packages/contract/src/{stream,index}.ts`, `docs/API-CONTRACT.md`, the migration, `runtimes/score/tools/sandbox.ts`, `runtimes/score/sandbox/{docker-run,sandbox-store,cleanup}.ts` | 1 |
| `http/workspace.ts`, `workspace/agent-workspace.ts`, `domain/workspaces.ts` | 2 |
| none (new files only) | 3, 4 |
| `scripts/process-starts-static.test.mjs` (one new file that may start a process) | 5 |
| `domain/watch-read.ts` (one question: who is in which file) | 6 |
| `apps/web/src/components/CodeEditor.tsx`, `apps/web/src/routes/team/{WorkspaceTree,WorkspaceFile,workspace-queries}.ts(x)` | 7 |
| `apps/web/src/bold/needs/needs-model.ts`, `BoldNeedsYou.tsx`, `themes/protected-surfaces.ts`, `styles/protected.css` | 8 |
| `App.tsx`, `bold-links.ts`, `shell/{rail-items.ts,RailIcon.tsx}`, `bold-shell-model.ts`, `bold/PanelFile.tsx`, `start-server*.ts`, `app-routes-collaboration.ts` | 9 |

**Reused:** `workspace/*` (paths, secret names, `etag` and 412), the Docker sandbox, the command check of R3-3, `domain/line-diff.ts`, CodeMirror in `CodeEditor.tsx`, the drafts and the conflict choices of `WorkspaceFile.tsx`, `watch_frames` of the surface `editor`, Needs you, Direct chats.
**Not reused:** the Terminal page (`terminal/manager.ts`). It is the person's own full shell on the computer and stays apart.

## Contradictions and gaps, and what these briefs do
1. **PLAN has no RT.U4.** Proposed "Done when": _in fake mode the prototype's whole path works (open, edit, conflict, comment, stage, commit, review, push after a card); with a folder full of traps (hooks, settings, filters, submodules, links) nothing of it runs outside the box; and once live, a commit made in Code is pushed to a test repository._
2. **The prototype has one repository.** 7 adds a select where its name stands: agents, then projects.
3. **The prototype's "Discard" has no question.** Here it asks once and keeps the text for "Undo" (4).
4. **"Push" in the prototype is the agent's card in its chat.** Here it is the person's own ask, in the dialog and in Needs you, not in a chat: no agent asked for it.
5. **Linked worktrees** (`.git` is a file) don't work in the box, because the repository lies outside the folder (decision 198). Files and editor work; Git says why it doesn't.
6. **Codex and Hermes agents** run their own commands elsewhere. In Code, Git and the terminal of their folders use the box too, without network: `pnpm install` can't work there, and the page says so.
7. **Without Docker** files, editor and comments work; Git, terminal and push don't, with the reason. There is no weaker way (`R3-4f`).
8. **`review_comments`** needs a job and an agent; a person's line comments get a table of their own (6).
9. **`RT.R7-10`** rebuilds pages under `routes/team/`: whoever comes second takes over the first one's files.
10. **`R3-4h`, open today** (a hook left by an agent runs when the person commits in their own shell), stays open for the person's own shell. In Code it can't happen.

## Open questions for the owner (default used if unanswered)
1. **Push with your own Git sign-in on this computer?** Recommended: yes. Git uses it as in your own terminal; Score never reads or stores it. Only you can press Push, and you are asked each time.
2. **Which name stands on commits you make in Code?** Recommended: yours, asked once and kept in Settings. Commits by agents keep the agent's name.
3. **Checks a repository runs before a commit (hooks) don't run in Code.** Recommended: accept that; the page says so, and you can run them by hand in the terminal below.
4. **"Force push", merge and rebase?** Recommended: not in Code. When both sides changed, Score says so and an agent or your own terminal solves it.

## Rules (all RT.U4 briefs)
Follow AGENTS.md, licensing included, and RT-runtime 16. Files at most 450 lines, tests too. No persona names: use `lead`, `builder`, `reviewer`, `designer`. No new dependency. Never weaken, skip or delete a test of a fixed bug; a new bug gets a test that fails without the fix. Property tests use fast-check with modest `numRuns`, never `fc.configureGlobal`. Clocks are handed in; no test waits for real time.
**No network, no Docker, no real key:** no test and no coder runs `docker` or opens an outside connection; processes and sockets are handed in. Never read `~/.score`, `~/.hermes`, `~/.codex`, `.env`, `auth.json` or any secret file; never run `scripts/score`, `hermes`, `codex` or `claude`; leave ports 8740, 8741 and 8790 alone; no `pkill`, `killall`, `git stash`, commit or push.
Don't edit the contract, `docs/API-CONTRACT.md`, `docs/ARCHITECTURE.md` or a file another task owns: stop and say what is missing. An invariant you find that no brief names goes into the report with its proof or a counterexample. Coders run `pnpm lint`, `pnpm format:check` and `pnpm typecheck`; the lead runs the tests, one suite at a time.
**Report:** files changed, lines added and removed, measured time of what changed, check results, map and ledger lines, open questions.
