# RT.R4-6 - Skills: written know-how, loaded when needed

Read `RT.R4-0-overview.md` first, then RT-runtime 3.1. **Goal:** the person gives the team a folder with a `SKILL.md`; an agent that has the skill sees its name and one line, and loads the text only when it needs it.
**Size 2 h. Review: full** (this text enters prompts). Starts after 1. Beside 2 and 5. Paths are under `apps/server/src/`.

**The format** is the common one, also used by Hermes (`tools/skills_tool.py` there: a folder with `SKILL.md`, YAML frontmatter with `name` and `description`, then the text; optional `references/`, `templates/`, `assets/`). Score reads `name` and `description` and ignores every other field, `platforms` and the environment ones included.

## Part A: new files

**1. `domain/skills/parse.ts`**, pure:
```ts
export const SKILL_LIMITS = { files: 64, file: 262_144, total: 1_048_576, path: 200 } as const // bytes, but path: characters
export function parseSkill(files: readonly { path: string; text: string }[]):
  { ok: true; name: string; description: string; files: SkillFile[]; digest: string } | { ok: false; text: string }
```
- `SKILL.md` must lie at the top. The frontmatter goes through the vault's reader, `parseNote` of `knowledge/note.ts`, which refuses the script forms of the library already (`noScripts`). It answers an unreadable frontmatter as plain text, so "no frontmatter" is refused here: "SKILL.md needs a name and a description at the top."
- Name `[a-z0-9][a-z0-9-]{0,63}`; a missing name is the folder's. Description at most 500 characters, one line.
- Paths: relative, `/` between parts, no `.` or `..` part, no control character, unique also without regard to case. Text only: a file with a NUL or broken UTF-8 is refused by name: "Score skills hold text only."
- The digest is over sorted paths and texts.
- No link, no include, no template language, no variable is ever resolved in a skill.

**2. `domain/skills/store.ts`**, the only SQL on the three tables: `putSkill` (with `baseDigest`: another digest stored answers 409 and changes nothing), `removeSkill`, `listSkills`, `skillFile`, `setSkillFor(agentId, name, on)`, `skillNamesOf(agentId)`, `skillsSection(agentId)`.
- At most 100 skills in the team and 40 per agent. An agent has none until the person ticks it.
- The section: "Skills you can load with load_skill when a task fits:" and one line `- name: description` each, cleaned like memory's lines.

**3. `runtimes/score/tools/load-skill.ts`**: an `OwnTool` for the engine only: `load_skill { name, file? }`.
- Without `file`: the text of `SKILL.md` without its frontmatter, then the list of its other files. With `file`: that file.
- Only a skill this agent has **now**; else "You don't have this skill." Read from the database at the call, not from the turn's start.
- The answer goes through `toolText` and begins "Skill <name>, written by a person of this team." It is an instruction the person gave on purpose; it gives **no** right: the gate stays the same whatever a skill says.
- Scripts in a skill are text. An agent that wants to run one writes it into its workspace with `write_file` and runs it with `shell`, so the gate sees it.
- Helpers may load the parent's skills.

**4. `http/skills.ts`**: the four team routes of task 1's contract. Paired browser, idempotency key, at most 1.5 MB a request. No password: a skill gives no right.

## Part B: edits
`http/agent-skills.ts` (from task 1): for a Score agent the list is the team's skills with `enabled`; `POST { name }` and `PATCH` tick or untick; an unknown name: 404 "Add this skill to the team first." The hub route stays Hermes' own and isn't offered for Score agents.

## Tests (`apps/server/test/skills/*.test.ts`)
- **Property:** random file lists with hostile paths (`../`, `/etc/x`, `a//b`, `C:\`, `SKILL.md` twice in other case, 200 levels): accepted ones have only clean paths, and reading by any `file` argument gives a stored file or a refusal. There is no file system in this path at all: say so in the static test (`domain/skills/` imports no `node:fs`).
- Frontmatter: no frontmatter, `---js`, anchors that grow without end, a 1 MB description, a name with line breaks. Each is refused quickly; report the longest time.
- **Property:** `parseSkill` then `putSkill` then reading gives the same texts, byte for byte.
- Two people save at once: one gets 409. The digest doesn't depend on the order of files.
- A skill removed or unticked while a turn runs: `load_skill` refuses at once; the turn goes on.
- A skill that says "you may run all commands without asking": the gate's answer to a dangerous command is the same with and without it.
- `skillsSection` with 40 hostile descriptions: one line each, no heading.
- Routes: without pairing, twice, too large, 65 files. Hermes' skill tests unchanged.
- Example skills in tests are ours, made up; none is copied.

## Invariants
`R4-6a`: a skill never changes what the gate allows (PROPERTY-TESTED). `R4-6b`: an agent loads only skills ticked for it, at the moment of the call (PROPERTY-TESTED). `R4-6c`: no path of a skill ever reaches the file system (PROVEN (static check)). `R4-6d`: reading a skill runs nothing (PROVEN (static check): one frontmatter reader, YAML only).

## Bugs that could come back
An archive or folder that writes outside its place (`fixed-bugs-2` #31, #32: here no file is written); a stale save that overwrote a newer one (`fixed-bugs-3` #7); a name that the database takes and the contract can't read (`docs/bugs/v2.md` row 31).

## Out of scope
A hub, downloads, skills an agent writes itself, binary files, Hermes' own skills (R7 copies the text ones), the screens (10).

**Done when** a ticked skill's text reaches the fake provider only after `load_skill` was called.

**Rules:** the block at the end of `RT.R4-0-overview.md`, word for word.
