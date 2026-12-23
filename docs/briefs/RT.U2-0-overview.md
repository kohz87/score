# RT.U2-0 - Overview: Boards

**Goal:** several boards on which people and agents draw at the same moment, and nothing anybody drew gets lost.
**Read first:** `docs/design/v2/prototype/make.js` (Boards) and `style.css` there; `docs/design/v2/README.md`; `docs/briefs/RT.U1-0-overview.md` and `RT.U1-8-chat-look.md` (spacing); RT-runtime 7.5; AGENTS.md; CLAUDE.md; DECISIONS 189-198.
**Words:** _item_: a sticky, a box or a frame. _Connection_: an arrow between two items. _Change_: one small act on a board (add, move, text, delete, connect). _Order_: the number the server gives each change of a board.
**The idea:** a board is never saved whole. Every act is one small change; the server puts them in order, stores each with its author, and tells everybody. A browser that was away asks for the changes since the last number it knows.

## What the person sees when it is done
- "Boards" in the rail. The page is the prototype's: the select of boards, the tool row, the dotted canvas, "Ask an agent to draw" beside it.
- What `designer` draws appears while they draw, with their name on the card. Your own card doesn't jump while you drag it.
- Undo takes back **your** last act, never somebody else's. What an agent just drew has a button of its own.
- Two people change the same text: the second one sees both and chooses.
- Everything works from the keyboard. Export gives Mermaid text, SVG and PNG.

## Tasks
| Task | Owns | Who | Size | Review, and why | Starts after |
|---|---|---|---|---|---|
| 1 Foundation | Contract, migration | Lead | 1 h | full: migration | RT.R6-1 merged (number of the migration) |
| 2 Changes in order | Store, routes, event | Agent | 2 h | full: stored data | 1 |
| 3 Agents draw | Tools of agents | Agent | 1.5 h | full: rights | 2 |
| 4 The page | Canvas, mouse, live updates | Agent | 2.5 h | light | 1 |
| 5 Keyboard, undo, export | The rest of the page | Agent | 2 h | full: export of hostile text | 4 |
| 6 Join | Rail, wiring, sample, e2e | Lead | 1 h | full: all of it | 2-5 |

**Side by side:** 2 and 4 after 1; 3 and 5 after them. **Critical path:** 1, 4, 5, 6: 6.5 h of size.
**Review:** one for the whole batch, by a fresh Opus 5.6 session after the fixes.

## Who touches which existing file
A path appears once. `docs/CODEMAP.md`, the two ledgers and the counts in the static checks: **coders report the lines, the lead adds them.**

| File | Task |
|---|---|
| `packages/contract/src/{stream,index}.ts`, `docs/API-CONTRACT.md`, the migration | 1 |
| none (new files only) | 2, 4, 5 |
| `apps/server/src/mcp/handlers/{index,types,rights}.ts`, `apps/server/src/runtimes/score/tools/own-tools.ts` | 3 |
| `apps/web/src/App.tsx`, `apps/web/src/bold/bold-links.ts`, `apps/web/src/bold/shell/{rail-items.ts,RailIcon.tsx}`, `bold-shell-model.ts`, `apps/server/src/app-routes-collaboration.ts`, `start-server*.ts` | 6 |

**Reused:** the one writer queue `hub/ingest.ts` (a second message with the same identity is applied once), the event stream, `http/idempotency.ts`, `auth/human.ts`, the shared handlers of `mcp/handlers/` (Score agents call them inside the server, Codex and Hermes agents over MCP), Direct chats, `AgentGlyph`.

## Contradictions and gaps, and what these briefs do
1. **PLAN has no RT.U2.** Proposed "Done when": _in fake mode, two browsers and an agent change one board at the same moment, one browser loses its connection in between, and at the end all three have the same board with every change in it and its author; and the whole page can be used without a mouse._
2. **The prototype has no way to make, rename or delete a board.** 4 adds "New board…", "Rename…" and "Delete…" as the last entries of the board select, nothing else (question 2).
3. **The prototype's Undo puts back the whole board.** With two people that would delete the other's work. Undo is the opposite of one's own last change (2, 5).
4. **The prototype has no control for size or colour.** An agent may give both when it adds an item, from the prototype's colours. People can change the size of every kind of card since RT.U2-10 (owner, 2026-12-23), by its corners, its sides and with keys; colour still has no control.
5. **A frame doesn't carry what lies in it** when moved, as in the prototype. Nor does a new size change what is inside: a board stores no membership. Only which frame lies on which is kept, and that is settled when a frame is added (RT.U2-10).
6. **Under 1180px the panel "Ask an agent to draw" is hidden** in the prototype, so a phone has none. Kept.
7. **Export:** the prototype shows Mermaid and says "PNG and SVG export would sit here too". Both are built, in the browser.

## Open questions for the owner (default used if unanswered)
1. **May agents draw without asking each time?** Recommended: yes. Their switch "Score's own tools, with writing" has to be on, every change carries their name, and you can take back what an agent did in one act.
2. **Small additions to the board select** (new, rename, delete)? Recommended: yes, otherwise there is only ever one board.

## Rules (all RT.U2 briefs)
Follow AGENTS.md, licensing included, and RT-runtime 16. Files at most 450 lines, tests too. No persona names: use `lead`, `builder`, `reviewer`, `designer`. No new dependency. Never weaken, skip or delete a test of a fixed bug; a new bug gets a test that fails without the fix. Property tests use fast-check with modest `numRuns`, never `fc.configureGlobal`. Clocks are handed in; no test waits for real time.
**No network, no Docker, no real key:** no test and no coder runs `docker` or opens an outside connection; processes and sockets are handed in. Never read `~/.score`, `~/.hermes`, `~/.codex`, `.env`, `auth.json` or any secret file; never run `scripts/score`, `hermes`, `codex` or `claude`; leave ports 8740, 8741 and 8790 alone; no `pkill`, `killall`, `git stash`, commit or push.
Don't edit the contract, `docs/API-CONTRACT.md`, `docs/ARCHITECTURE.md` or a file another task owns: stop and say what is missing. An invariant you find that no brief names goes into the report with its proof or a counterexample. Coders run `pnpm lint`, `pnpm format:check` and `pnpm typecheck`; the lead runs the tests, one suite at a time.
**Report:** files changed, lines added and removed, measured time of what changed, check results, map and ledger lines, open questions.
