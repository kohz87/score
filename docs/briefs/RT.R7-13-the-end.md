# RT.R7-13 - The end: checks, documents, release, and the step in `~/.hermes`

Read `RT.R7-0-overview.md` first. **Written by the lead. Size 1.5 h, without the owner's part. Review: full**, together with 10-12, as the phase gate. Starts after 12.

## Part A: documents
1. `docs/ARCHITECTURE.md`: "Hermes is the runtime" and D2.1's two boundaries go; what is there instead: engines, gate, sandbox, desks, stores. D6 (redaction) stays, for Score's own way.
2. `AGENTS.md` and `CLAUDE.md` (**the owner agrees to the text first**): the boundary section, the plugin in the folder layout, Hermes' lines in Testing, Licensing 2's reading of the live install, the exception for `SOUL.md`, "System-level … `~/.hermes`". The rule "never read `~/.hermes`" **stays**, without its exceptions.
3. `docs/API-CONTRACT.md` against the routes (static check), `docs/SETUP.md`, README with new pictures from fake mode, `docs/PLAN.md` "Done when", `docs/DECISIONS.md` for what was decided on the way.
4. `docs/invariants/v2-runtime.md`: final status of 13 #17 (Hermes closed, Codex open by decision 198), #25, and the rows of R7. `docs/design/RT-runtime.md` section 14, risk 1: closed.
5. The runbook of 7 gets its last page: the commands below, and the second way back (tag, build, backup), **tried once** on a copy of the home.

## Part B: the release on the owner's computer, with the owner present
Order; stop at the first line that isn't as written:
1. The four ticks of the gate are in TASKLOG. `GET /api/settings/hermes-left` of the **running** version says none.
2. Pause the team, wait until nothing runs, stop Score. **Before the backup:** what is written after it is lost on the way back.
3. A backup of Score's home, by the way in `docs/SETUP.md`; its size and check sum are noted. A start of the new build **on a copy** of it, with its own journal, vault and ports and all agent work held (design 11.1): old chats, runs and reports read well, nothing is started. Score stays stopped meanwhile.
4. Install the new build, start, look: every agent, one turn on Score, one on Codex, a card, a repeating job run by hand, a screen, a report over old Hermes runs.
5. Something is wrong: stop, the build of `v2-last-with-hermes`, the backup by `scripts/score restore <backup-folder>` (SETUP: files copied back by hand aren't noticed, and old work could start again), start, lift the hold after a look. What was done since step 4 is lost, and is said so before.

## Part C: the step in `~/.hermes`, by the owner (question 5)
Score's plugin is still in each profile. It would go on sending to an address that answers 404, and it keeps waiting events in Score's folder (`hermes-plugin/score_bridge/spool.py`). So it is switched off, **per profile, one at a time**:

| Command | Undone by |
|---|---|
| `hermes -p <id> plugins disable score-bridge` | `hermes -p <id> plugins enable score-bridge` |
| `hermes -p <id> gateway restart`, only where a gateway should go on without Score. For `default` it can restart the gateway of every agent: once, at the end | - |
| Score as a tool server in a profile, if it was added there: `hermes -p <id> mcp list`, then `hermes -p <id> mcp remove <name>` | adding it again |

- All of these commands are in Hermes' source; none was tried here; what a disabled plugin leaves behind, and whether a running gateway needs the restart, is **(unverified)**: try it first on the profile that matters least.
- Score's approval rules, which the plugin carried into Hermes, end with it: **a Hermes agent that goes on by itself then asks only as Hermes' own settings say.** The owner is told this before the first command.
- No profile, session, memory or key is deleted. Uninstalling Hermes is the owner's own matter.
- The old folder of 3.x, too: only when the owner says so.

## Tests
The full check has the machine to itself. The rehearsal of B3. The static checks of 10-12 are part of `pnpm check`.

## Phase gate
One Opus 5.6 review of 10-13 against the tag, then the owner runs Gemini's whole-repo review. The prompt asks first for: a rule that went with the code; a place where "no value" used to mean Hermes; a page or route without its other half.

## Invariants
`R7-13a`: Score's home from before the release opens in the new version with the same counts of chats, messages, runs, jobs and approvals (measured in B3, noted with the numbers; PROPERTY-TESTED on made-up homes in 11).

## Bugs that could come back
A restore that starts old work again (design 11.1, "confirm-copy leaves a restore marker"); two servers with one identity.

## Out of scope
Dropping tables and columns (RT.E2), new features, deleting anything of the owner's.

**Done when** the overview's "Done when" is true on the owner's computer, the owner has signed it off in TASKLOG, and a week later nothing in Score's log names Hermes.

**Rules:** the block at the end of `RT.R7-0-overview.md`, word for word; parts B and C are done by the owner and the lead together.
