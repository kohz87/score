# RT.R3-3 - The command check: always blocked, dangerous, or neither

Read `RT.R3-0-overview.md` first, then RT-runtime 7.2 (the last two points). **Goal:** a pure function that names the dangerous categories in a shell command, with the names the team's rules already use.
**Review: full** (shell). **Can start now**, beside 2, 4, 5, 6. It is a help for the person, not a wall: the wall is the sandbox. So when it is unsure it says "match". Paths are under `apps/server/src/`.

## Step 1, a change of its own: move the names
`domain/engine/` may not reach `hermes/` (`scripts/engine-boundary.mjs`), but the names live in `hermes/pattern-keys.ts`. Move the file, unchanged, to `domain/engine/pattern-keys.ts` (`KNOWN_PATTERN_KEYS`, `ALWAYS_BLOCKED_KEYS`) together with `isKnownPatternKey` if it holds no Hermes logic. Update the importers:
`hermes/index.ts`, `hermes/approvals.ts`, `hermes/live/live-port-settings.ts`, `domain/team-rules.ts`; `http/rules.ts` keeps importing through `hermes/index.ts` only if the boundary check allows it, else report it (task 7 owns that file). Nothing outside `hermes/` may `export … from` it. Show by a line comparison that only the move happened. The upgrade drill tests stay green.

## Step 2: new files, in `domain/engine/command-check/`

| File | What |
|---|---|
| `normalise.ts` | Hermes' normalising step, same order: strips ANSI codes and NULs, folds full-width characters, removes backslash and empty-quote tricks inside words, folds line continuations |
| `split.ts` | Splits a command into its parts at `;`, `&`, `&&`, `||`, `|`, line breaks, and into `$(…)`, backticks, `<(…)`, `( … )`, `bash -c "…"` |
| `patterns-blocked.ts`, `patterns-files.ts`, `patterns-system.ts`, `patterns-vcs.ts` | `{ key, test }` rows, grouped by subject, each under 450 lines |
| `score-patterns.ts` | Score's own rows: `delete a repository` (`gh repo delete`, `glab repo delete`, a DELETE request to a repository address) |
| `check.ts` | The function below |

`CommandCheck` lands with task 1 part A (`types.ts` here); this task adds the function.
```ts
export type CommandCheck =
  | { kind: 'clear'; parts: readonly string[] }
  | { kind: 'match'; keys: readonly string[]; parts: readonly string[] }  // sorted, no doubles
  | { kind: 'blocked'; key: string }
export function checkCommand(command: string): CommandCheck
```
1. Always-blocked patterns first, on the raw text, the normalised text and each part. One hit is `blocked`.
2. Dangerous patterns, on the same texts. All keys that match are returned, not only the first: a card must name every reason.
3. **Too complex is a match:** unbalanced quotes, more than 5 nested levels, more than 200 parts, over 32 KB, `eval`, a command word that is itself a variable or a substitution, or a test that throws. Its key is `too complex to check`, which is Score's own, can't be put on "Go ahead", and is shown as "Score can't check this command".
4. `parts` go to the Never rules of task 2.

**Every pattern must be linear-time.** No nested quantifiers, no unbounded `.*` twice in one expression; where Hermes' expression has them, write a small scanner. Python and JavaScript differ: `\Z`, `(?i)` inside, `\w` with Unicode, `re.DOTALL`, look-behind. Each such row gets a comment.

## The source file
Coders never open `~/.hermes`. The lead puts `approval_detection.py` (MIT, Nous Research) with its version in a folder outside the repository and names the path in the start message (owner question 2). Until then do step 1, `normalise` and `split` from their descriptions here, `check.ts`, `score-patterns.ts` and the tests that need no list; leave the pattern files out, and say so. **Don't invent the missing patterns from memory.**
With the file: port each pattern, add the source path and copyright notice to `THIRD_PARTY_NOTICES.md` and one comment line on top of each adapted file.

**The list of commands with Hermes' answers** (`apps/server/test/fixtures/command-check/hermes-answers.json`): made once by the lead by running that one Python file on a list of commands (it only reads text; nothing is executed), with the version noted. At least one command that matches and one near miss per key, plus obfuscated forms: quotes inside words, `\r\m`, `$IFS`, full-width letters, continuation lines. The coder writes the list of commands; the lead makes the answers.

Windows and PowerShell keys: keep the names (rules may hold them), leave the patterns out, and list them in a constant with the reason "the sandbox is Linux". Keys about Hermes' own gateway stay ported: a local shell can reach nothing of it, but a rule may name them.

## Tests (`apps/server/test/engine/command-check*.test.ts`)
- The list: Score's answer is the same key, or stricter (more keys). Every difference is a row in a second file with its reason; the count is fixed in the test, so it can't grow unseen.
- Every key of `KNOWN_PATTERN_KEYS` either has a pattern with a matching and a non-matching example, or is in the Windows constant. No pattern gives a key outside the lists.
- **Property:** wrapping a matching command (after `true &&`, in `$(…)`, in `sh -c '…'`, with extra spaces, with a continuation line) never makes the match go away.
- **Property:** `checkCommand` never throws and always answers, over random text, random bytes read as text, and random shell words.
- **Time:** the worst of 200 made-up hostile inputs of 32 KB (long runs of one character, of quotes, of `$(`) stays under 50 ms. Report it, and the time for a common command.
- Everyday commands stay `clear`: `git status`, `pnpm test`, `rg foo`, `git push origin main`, `rm notes.txt`, a heredoc into a file. A check that asks about everything teaches people to click Approve.

## Invariants
`R3-3a`: a command Hermes calls dangerous is never `clear` for Score, over the list (PROPERTY-TESTED). `R3-3b`: a command the check can't read counts as a match (PROPERTY-TESTED). `R3-3c`: the check ends in time linear to the command (PROPERTY-TESTED).
`R3-3d`: every category name a rule can hold is one the check knows (PROVEN (exhaustive)).

## Bugs that could come back
Pattern names drifting between Score and Hermes (`apps/server/test/hermes/live/upgrade-drill.test.ts`); a key offered under "Go ahead" that is always blocked (`apps/server/test/hermes/approvals.test.ts`). Both files stay as they are except for import paths.

## Out of scope
Deciding (2), the sandbox (4), changing which categories exist for Hermes agents, the Rules page.

**Done when** the list passes with the differences written down, and step 1 is a pure move.

**Rules:** the block at the end of `RT.R3-0-overview.md`, word for word.
