# RT.U4-3 - The terminal's commands, and the ask

Read `RT.U4-0-overview.md` first, then `domain/engine/command-check/`, `runtimes/score/tools/gate-rules.ts` and `sandbox/docker-run.ts`. **Goal:** a person's line runs in the box of the agent's kind; a risky one asks; without a box nothing runs.
**Size 2.5 h. Review: full** (starts commands). Starts after 1. Beside 2, 4 and 6. New files under `apps/server/src/code/`.

## Files

**1. `command.ts`**: `runLine(folder, line)`. One line, at most 8 KB, `bash -c` in the box: no network, only the folder, the limits of R3-4, 2 minutes, 1 MB of output. It is not a live shell: no `cd` that stays, no keyboard input. The page says so ("Each line starts in the project's folder").
- One command at a time per folder for people; an agent's own run doesn't wait for it and isn't waited for.
- Row first (`running`), then the box. After a restart: `lost`, "Score stopped while this ran. It may have done part of its work."
- Output comes in pieces, at most 4 a second, through the guarded `GET …/commands/:id?after=` (the stream event `code.command.updated` carries ids only); redacted like an agent's; control codes taken out, colours too.
- Stop ends the box, as an agent's does.

**2. `line-check.ts`**, pure: the command check of R3-3 on the line.

| It says | Then |
|---|---|
| clear | runs |
| match, or `partial` | an ask, with the reasons in words |
| blocked | never: the same sentence an agent gets |

`git push`, `git pull`, `git fetch`: not run, "Use Push above: this terminal has no network."

**3. `asks.ts`**: the store for all three kinds: `openAsk(kind, folder, card)`, `answer(id, choice, digest)`, `take(id, digest)`.
- `digest` over kind, folder key and the whole card; the answer must carry the digest that was shown. `take` changes `allowed` to `used` in the same transaction that stores the start, and only with the same digest.
- Open for 10 minutes; a server's restart closes open ones. "Allow" is for once; there is no "always", no "for this session", and neither `approvals: off` nor a rule of an agent plays a part.
- Only a person answers. No tool and no route of agents knows asks.
- The card holds the **whole** command, however long, with control characters written out.

**4. `http/code-commands.ts`**: the routes of commands and asks.

**5. `tidy.ts`**: commands older than 30 days, and all but the last 500 of a folder, go.

## Tests (`apps/server/test/code/{command,asks}*.test.ts`), with the scripted box of R3 (`fake-sandbox.ts`)
- **Property:** random lines, answers, double answers, restarts at each border: nothing the check calls risky starts without its own answer; nothing starts twice; each row ends.
- **Property:** a card changed by one character after it was shown: the answer is refused.
- **Exhaustive:** box off, not ready, image missing, Docker gone during the command: nothing runs anywhere else.
- Every example of `command-check`'s own tests gives the same verdict here.
- 100 MB of output, no line break, `ESC ]52` (writes the clipboard), text that turns its direction: harmless and cut.
- The static check: no new file starts a process.

## Invariants
`U4-3a`: a person's command runs in the box or not at all (PROPERTY-TESTED). `U4-3b`: one answer starts at most one thing, the one shown (PROVEN (database), with U4-1b). `U4-3c`: no agent can answer an ask (PROVEN (static check): no handler imports it).

## Bugs that could come back
R3-4j (half a key at the end of cut output); a box made after Score stopped waiting (R3-4g).

## Out of scope
A live shell, long-running servers, network for the terminal.

**Done when** the first property holds and `ls`, a test run and an asked `rm -rf build` work on the scripted box.

**Rules:** the block at the end of `RT.U4-0-overview.md`, word for word.
