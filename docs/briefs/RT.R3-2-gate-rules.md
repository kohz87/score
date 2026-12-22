# RT.R3-2 - The gate's rules, without side effects

Read `RT.R3-0-overview.md` first, then RT-runtime 7.1 and 7.2. **Goal:** one function that says for every call: run, block, error or ask. No database, no clock, no process.
**Review: full** (approvals). **Can start now**, after 1 part A. Beside 3, 4, 5, 6. Paths are under `apps/server/src/runtimes/score/tools/`.

## Part A: new files. There is no part B

**1. `check-call.ts`**: `checkCall(name, args, table): { ok: true; call: CheckedCall } | { ok: false; text: string }`. zod `strictObject` per tool; unknown fields are refused. For an MCP tool, `serverId`, `origin` and `toolDigest` come from the table of **the request the call answers**, never from the database: they say what the model was shown. Limits from `limits.ts`: command 1 to 32 KB, path 1 to 4096 bytes, no NUL anywhere, timeout 1 s to 600 s (default 120 s), text of a write up to 256 KB. The error text names the field and the rule, never the value.

**2. `digest.ts`**
```ts
export function canonicalJson(value: unknown): string // keys sorted by code unit; only null, boolean, finite number, string, array, plain object
export function callDigest(call: CheckedCall, place: Place): string // 64 hex characters, SHA-256
```
The digest covers tool, **all** arguments (server address and `toolDigest` of an MCP tool included), folder, sandbox and network. Anything `canonicalJson` can't write (undefined, a date, NaN, a lone surrogate, `__proto__` as a key) throws: the gate answers "error", never a digest of less than the call. The text starts with `score-tool:v1` and a line break, so a later format can't collide.

**3. `card.ts`**
```ts
export interface CardText { title: string; command: string; description: string; grant: string }
export function cardText(call: CheckedCall, place: Place, reason: string): CardText
export function shownCompletely(real: string, redact: (text: string) => string):
  { ok: true; text: string } | { ok: false; why: 'too_long' | 'hidden_syntax' | 'hidden_text' }
```
- `command` is the whole call as the person must judge it: the command itself; the address; server, tool and arguments as indented JSON. Control characters, bidirectional and zero-width ones are written as `\u{202e}`; the text on the card is never reordered by its content.
- `too_long`: more than 2048 UTF-8 bytes **after** redacting and escaping. It is measured the same way `redactBounded` cuts, so what passes here is stored whole.
- **Hidden parts:** `shownCompletely` compares the real text with the redacted one. Take the parts between the `[redacted]` marks, find them in order in the real text, and look at what each mark replaced. A replaced part with `$(`, a backtick, `|`, `;`, `&`, `<`, `>`, a line break, or a control character: `hidden_syntax`. When the parts can't be placed in exactly one way, or the real text itself holds `[redacted]`: `hidden_text`. When in doubt it is refused.
- Texts for the model: `too_long` "This call is too long to show a person. Write it to a file in the workspace or split it, then call again." `hidden_syntax` and `hidden_text` "Part of this call would be hidden from the person who approves it. Keep secrets and shell syntax apart, then call again."

**4. `gate-rules.ts`**
```ts
export interface GateFacts {
  mode: 'manual' | 'smart' | 'off'
  never: readonly string[]                 // team's and the agent's own Never rules
  goAhead: ReadonlySet<string>             // team's list minus what the agent took back
  command: CommandCheck | null             // task 3, for shell only
  grants: ReadonlySet<string>              // live grant keys of this session
  mcp: 'run' | 'ask' | 'off' | 'unknown' | null
  own: 'allowed' | 'not_allowed' | null    // the agent's right to one of Score's own tools
  shown: ReturnType<typeof shownCompletely>
}
export type GateDecision =
  | { do: 'run'; by: 'table' | 'off' | 'go_ahead' | 'profile' | 'grant'; grantKey?: string }
  | { do: 'block'; text: string } | { do: 'error'; text: string }
  | { do: 'ask'; reason: string; keys: readonly string[]; grantKey: string }
export function decide(call: CheckedCall, place: Place, facts: GateFacts): GateDecision
export function grantKey(call: CheckedCall, place: Place, keys: readonly string[]): string
```
First match wins, exactly the table of 7.2:

| # | Case | Decision |
|---|---|---|
| 1 | `never` or always-blocked matches a command, in either sandbox and every mode | `block`: "This is on the team's Never list." or "Score never runs this command." |
| 2 | A fact that this kind of call needs is null or `unknown`; `own: 'not_allowed'`; `mcp: 'off'` | `error` |
| 3 | File tools; own tools with `allowed` | run, `table` |
| 4 | Docker shell, no match | run, `table` |
| 5 | Docker shell with matches | every key in `goAhead`: run, `go_ahead`. `off`: run, `off`, **except** the keys of `ALWAYS_ASK`. A grant for the same key set: run, `grant`. Else ask |
| 6 | Local shell | `off`: run, with the same exception. A grant for the exact digest: run. Else ask, also when "Go ahead" holds the matched category |
| 7 | `web_fetch` | `off`: run. A grant for the host: run. Else ask |
| 8 | MCP | `mcp: 'run'`: run, `profile`. A grant: run. Else ask, in `off` too |

- `smart` equals `manual`. `ALWAYS_ASK` is a constant list: both force-push keys of git and "delete a repository" (a key of Score's own, task 3). Owner question 3; with "no" the list is empty.
- An `ask` whose `shown` isn't ok becomes `error` with the text above. So `ask` always means: this whole call is on the card.
- A match with several keys needs all of them allowed; a grant covers exactly the sorted set that was shown.
- **Never rules** are globs over a command. `*` and `?`, against the whole command and against each entry of task 3's `parts`, without regard to case. How Hermes matches them exactly is **(unverified)**: the lead compares it with the source file of task 3. Until then the wider match wins, since these rules only ever block.
- The host is `hostKeyOf` of task 1, the same function that `web_fetch` uses.
- `grantKey` is the SHA-256 of canonical JSON of: kind (`digest`, `keys`, `host`, `mcp`), its value (host with scheme and port; server id, address, tool and `toolDigest`), folder, sandbox, network. A change of any place field gives another key, so an old grant can't match; nor can one for a tool its server has redefined.

## Tests (`apps/server/test/score/gate-rules*.test.ts`)
- **Exhaustive (13 #12):** every kind × mode × sandbox × network × each fact in each value: compared with a table written out in the test, not computed. No `ask` without a shown call, no `run` with a missing fact, no `always` anywhere.
- **Property:** a stricter fact (a Never more, a go-ahead less, a grant less, `run` to `ask`) never turns block, error or ask into run.
- **Property (13 #32):** random commands with random secrets of each known shape and the name rule, glued to shell syntax: when `shownCompletely` says ok, putting the hidden parts back gives the real command, and no hidden part holds shell syntax. Bytes 2047 to 2049 with characters of 1 to 4 bytes.
- **Property:** `callDigest` is equal exactly when the calls are equal: random nested arguments, shuffled keys, one changed character, `"1"` against `1`, each place field, another `toolDigest`. The same for `grantKey`.
- Report the time of `decide` with a 32 KB command.

## Invariants
13 #12 (PROVEN (exhaustive) for the table), 13 #32 (PROPERTY-TESTED). `R3-2a`: a stricter setting never makes a call run that asked before (PROPERTY-TESTED). `R3-2b`: two different calls never share a digest input (PROPERTY-TESTED).

## Bugs that could come back
Text cut before it was redacted, or a key's tail left by a cut (`fixed-bugs-2` #91, `fixed-bugs-1` #14); a card that shows less than what runs (row 60 of `v2-runtime.md`, still open for Hermes).

## Out of scope
The command patterns (3), reading settings and grants (7), waiting, cards on screen.

**Done when** the exhaustive table passes and no import of these files has an effect.

**Rules:** the block at the end of `RT.R3-0-overview.md`, word for word.
