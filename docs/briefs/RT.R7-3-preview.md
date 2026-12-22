# RT.R7-3 - The preview: what comes along, what stays, what is in the way

Read `RT.R7-0-overview.md` first, then `RT.R3-13-engine-change.md`. **Goal:** from what the reader found, one pure function makes the whole plan of the move; the person sees all of it, and the move does exactly that.
**Size 1.5 h. Review: full** (it decides what is lost). Starts after 1. Beside 2 and 5. Paths are under `apps/server/src/domain/hermes-copy/`.

## Part A: new files
**1. `plan.ts`**, pure: `planCopy(found: Found, to: 'score' | 'codex', have: Have): CopyPlan`. `Found` is everything `HermesSource` gave, each part whole or `{ error }`. `Have` is what Score has already: providers with keys, skill names with digests, the zones and forms of schedules it takes.

| In Hermes | To Score | To Codex |
|---|---|---|
| Description | Role, at most 200 characters; the rest is put on top of Instructions, `changed` | the same |
| `SOUL.md` | Persona. Hermes' own default text, also its older ones: `left`, "Hermes' standard text" | first part of the one text |
| `AGENTS.md` of the profile | Instructions | second part; over the limit: a blocker with the numbers |
| Model | the same model at a provider of the same kind, if Score has one with a key; else none: "Pick a model" | the model name only if Codex offers it |
| Spare models | those that map; the others `left` | `left` |
| Notes | one by one, `about` kept; over 2,000 characters: split at a paragraph, `changed`; past R4-5's limits: `left`, "There is no more room" | `left`, "Codex has no notes" |
| Skills | through `parseSkill`; a refused one `left` with its sentence; name taken by another text: `name-2`, `changed`; the same digest: joined | `left` |
| Jobs, tasks | task 5's `mapJob` and `mapTask` | `left` |
| Approval rules | `left`, always: "Score asks again. You can allow things for a job as they come up." | the same |
| Tools, MCP servers, network, the local shell | `left`: "Turn on what it needs on its page." The names are listed | the same |
| Messaging channels | `left`, in red: "It can't be reached on Telegram any more." | the same |
| Outside sessions | `left`, with their number and the way to import them first | the same |

**A copy never gives a right.** Sandbox `docker`, network off, no tool servers, the switch of R6 off, whatever Hermes allowed.

**2. `standard-texts.ts`**: hashes (SHA-256 of the text with one kind of line end, trimmed) of Hermes' standard `SOUL.md` texts, from `hermes_cli/default_soul.py` (`DEFAULT_SOUL_MD` and `_LEGACY_TEMPLATE_SOULS`, MIT). **The lead makes the list** from the installed source before the task starts; the coder gets hashes, not texts.

**3. `preview.ts`**: `previewCopy(source, sqlite, agentId, to): Promise<HermesCopyPreview>`:
- Reads all parts at the same time; a part that fails is shown as failed with its reason, and blocks the move only if it is a text, the notes, the jobs or the tasks. Never "nothing there" for "couldn't read".
- `blockers`: R3-13's `previewEngineChange` for the target, plus `hermes_job` for each job still **on** in Hermes (a copied job and the old one must never both run) and `hermes_task` for each task that is running there.
- `first`, the commands to copy, each with its reason: `hermes -p <id> cron pause <job>` per job that is on; `hermes -p <id> gateway stop` when the gateway is on, "after the move". **For `default` the gateway command is shown only after every other agent has moved or been left in Hermes, with "This can stop the gateway of all your Hermes agents."** With one gateway for the whole computer a named profile is only parked, but `default` is exempt from that path (`hermes_cli/gateway_profile_lifecycle.py`, `profile_lifecycle`), so its stop ends the shared one, and with it the jobs and messengers of agents left in Hermes. Score doesn't know how the owner's gateway is set up, so it always says this. `<id>` and `<job>` must match strict patterns, or no command is made and the text says to do it by hand. Both commands exist in Hermes' source (`hermes_cli/subcommands/{cron,gateway}.py`); what they print wasn't tried **(unverified)**, task 7 does.
- `digest`: over everything read (sorted, with lengths), the target and the plan. No text goes into a log.
- Texts go to the browser whole, as the person must judge them; at most 1 MB in all, longer ones with "Show all" by part.

## Tests (`apps/server/test/hermes-copy/plan.test.ts`, `preview.test.ts`)
- **Property (nothing gets lost without a word):** for random finds, every item found is in the preview exactly once, as copied, changed or left with a reason; the characters of a changed text are all in its results, or the reason names the cut.
- **Property (no rights):** whatever Hermes allows, the plan's profile has network off, `docker`, no servers, no grants, `screen` off.
- **Exhaustive** over kind of sign-in, target and "Score has a provider with a key": the suggested model or the reason.
- Standard texts: each known one, with Windows line ends and a blank line at the end; one changed letter means it is the person's and is copied.
- Two agents with skills of one name: equal, different, three of them.
- `default` first, in the middle and last of three agents, one of them left in Hermes: the stop command comes only at the end, with its warning.
- A job turned on after the preview; a failed part of each kind; ids like `x; rm` in a job id: no command.
- Extend R3-13's test "every stored reference to an agent is known" to the new direction.
- The digest changes with any change of any part, and doesn't with another order of reading.

## Invariants
`R7-3a`: everything found is accounted for (PROPERTY-TESTED). `R7-3b`: a copy never carries a right (PROPERTY-TESTED). `R7-3c`: a shown command holds only checked words (PROPERTY-TESTED).

## Bugs that could come back
An unknown kind of reference that passed quietly (R3-13's static test); a text cut without a word; an engine that lost its work because a list couldn't be read (`docs/bugs/v2.md` row 31).

## Out of scope
Writing (4), how a job is translated (5), pressing buttons in Hermes.

**Done when** the two properties hold for random finds.

**Rules:** the block at the end of `RT.R7-0-overview.md`, word for word.
