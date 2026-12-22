# RT.R7-2 - The reader: Hermes for the copy, without a way to write

Read `RT.R7-0-overview.md` first. **Goal:** `HermesSource` of task 1, for the real Hermes and for tests, that reads whole texts, takes out keys and can't change anything.
**Size 1.5 h. Review: full** (it reads beside secret files). Starts after 1. Beside 3 and 5. Paths are under `apps/server/src/`.

## Part A: new files
**1. `hermes/live/copy-source.ts`**: `createCopySource(deps: { hermesHome: string; port: CopyReads }): HermesSource`, where `CopyReads = Pick<HermesPort, 'readAgentFile' | 'readModelSettings' | 'readApprovals' | 'listTasks' | …>`, reading members only. It uses what exists:

| Part | From | Care |
|---|---|---|
| Role | the profile's description, as the Team page reads it | |
| `soul`, `agents` | `readAgentFile` | whole; a missing file is `null`, not an error |
| Model and spare models | the profile's model (config index) and `readModelSettings` | `signIn` from the provider list that says how a provider is signed in; **not** from `auth.json`, which is never opened. Not known: `other` |
| Notes | `memories/MEMORY.md` and `USER.md`, split as `hermes/live/memory.ts` does | export its safe `readFile` and split; **no second copy of them**. Whole entries instead of the first 2,000 characters |
| Skills | the profile's skill folders | see below |
| Jobs | the reader in `hermes/live/routines.ts` | its raw row before cutting; every field that is set and isn't used goes to `left` |
| Tasks | the board that `listTasks` reads, read-only | open ones, and those done in the last 30 days |
| Extras | `readApprovals`, tools that are on, `listAgentChannels` (names only), number of outside sessions, gateway state | a failed read is "unknown", never "none" |

**Skills:** only regular text files below the skill's folder; no links; at most `SKILL_LIMITS` (R4-6); a binary, too large or unreadable file goes into `left` with its reason. A skill that came with Hermes and wasn't changed is `builtin: true`: Hermes keeps `skills/.bundled_manifest` with a line `name:hash` per skill it brought (`tools/skills_sync.py`; older files hold only names). How the hash is made is read there by the lead and written into the brief before the start; without a match, `builtin` is false.

**2. Keys:** every text passes `redactKeys` before it leaves this file. An item in which something was taken out says so: "A key was removed from this text."; the preview shows it. `redact` isn't used: it also hides things that aren't keys, and the copy would lose text.

**3. `hermes/fake/copy-source.ts`**: a made-up source for fake mode and the tests of 3-7: three agents (`lead`: everything; `builder`: ChatGPT sign-in, a skill with a script; `designer`: untouched defaults), with a job that has a script, a note of 5,000 characters, a planted key in each kind of text, and two agents with different skills of the same name.

## Rules
- It opens files read-only through descriptors, no links, size-capped, as `memory.ts` does. **Files it may open are a list**; `.env`, `auth.json`, `state.db` and session files aren't on it, and a test proves that this file never opens them. The number of outside sessions comes from the port's existing read-only list, which reads `state.db`; without that database it is "unknown".
- One agent's read takes at most 10 s and 20 MB; more is an error with the part's name.
- A read that changes under it (a job added between two reads) is caught by the digest in 3 and 4.
- Nothing starts a program but the reads that already do.
- When a value is unknown, it says so. It never fills in a default.

## Tests (`apps/server/test/hermes-copy/source.test.ts`; made-up profile folders in a temporary folder)
- **Property:** random notes and texts written as Hermes' files: read back whole and in order; the separator inside a line, Windows line ends, an empty file, 256 KB.
- **Property:** planted keys of every form in the list of `redact-keys.property.test.ts`, in every part: none leaves; the text around them stays.
- A folder in which `.env`, `auth.json` and `state.db` are traps (a made-up file system that throws on opening them): every part is read, nothing trips.
- The folder's content, times and rights are the same before and after (hash of the whole tree).
- Links, a folder of another user, a skill of 2,000 files, broken YAML, a broken job file: an error or `left` with a reason, never half a part without a word.
- Static: `CopyReads` lists only reading members; nobody but the file for wiring makes the source (report the line for the lead).
- The fake source fulfils the same tests of shape.
- Report: time for a profile with 50 notes, 40 skills and 20 jobs.

## Invariants
`R7-2a`: reading changes nothing in the profile's folder (PROPERTY-TESTED). `R7-2b`: no key leaves the reader (PROPERTY-TESTED; keys of unknown form remain possible, as everywhere). `R7-2c`: what can't be copied is named (PROPERTY-TESTED).

## Bugs that could come back
A text cut without a word (`descriptionComplete` exists because of one); an empty answer for "couldn't read" (`docs/bugs/v2.md` row 36's cousin); redaction that split a text at the wrong place (`fixed-bugs-1` #13, #14).

## Out of scope
Deciding what is copied (3), writing anything, the person's outside sessions (their import exists).

**Done when** the traps are never touched and the tree's hash doesn't change.

**Rules:** the block at the end of `RT.R7-0-overview.md`, word for word.
