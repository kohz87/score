# RT.R6-1 - Rehearsal of the box, then types, contract, migration

Read `RT.R6-0-overview.md` first. **Written by the lead. Size 2 h. Review: full** (confinement, migration). Paths are under `apps/server/src/`.

## Part A: the rehearsal, before a line of product code (about 1 h, with the owner's OK)
A throwaway script in a temporary folder outside the repo, with a made-up profile folder. No page from the internet: a file in the folder and `data:` addresses. Never the person's own Chrome profile, never a second start of a browser that is open. Measure and write the answers into `docs/design/SPIKE-desk.md` (new, at most 120 lines). Known here: `/usr/bin` has `Xvnc`, `xauth`, `xfwm4`, `google-chrome` and `bwrap`; not `chromium`, `openbox` or `xdotool`. The Chrome program itself usually lies in `/opt/google/chrome` **(unverified)**.

| Question | If not |
|---|---|
| Does Xvnc run inside `confinedCommand`'s box (`--unshare-all`, no network) with `-rfbport -1 -rfbunixpath <folder>/rfb.sock -rfbunixmode 0600 -SecurityTypes None -nolisten tcp`? These options are the ones Hermes' `launcher.sh` uses | R6 stops |
| Does `/tmp/.X11-unix` in the box's own `/tmp` work, and is no socket without a file open outside (`ss -xl` before and after)? | Add the X cookie and note the gap |
| Does Chrome start in the box **with** its own sandbox? | With `--no-sandbox`: question 5 |
| Does it draw without a window manager at `--window-position=0,0 --window-size=1440,900`, and does a typed key reach the page through RFB? | Add `xfwm4`; it may want a D-Bus session, as Hermes starts one |
| Does `--remote-debugging-pipe` work with file descriptors 3 and 4 given by a Node parent inside the box? | A port on the box's own loopback, which nobody outside can reach |
| Does the box's own `127.0.0.1` exist, and does Chrome send everything, DNS included, through `--proxy-server=http://127.0.0.1:<port>`? Look at what the proxy sees; check QUIC, WebRTC, prefetch and Chrome's own calls home | List the switches that are needed |
| Memory and time: empty, one page, five tabs; start to first picture; stop | Change the limits of overview gap 10 |

Everything started is ended by its own pid at the end; look with `ps` that nothing is left.

## Part B: types (`apps/server/src/desks/types.ts`)
```ts
export type DeskId = string // an agent's id, or 'shared'
export interface DeskPaths { folder: string; rfb: string; control: string; proxy: string } // three sockets, 0600, in a 0700 folder
export type DeskState = 'off' | 'starting' | 'running' | 'unavailable'
export interface Desks {
  state(id: DeskId): { state: DeskState; reason: string | null }
  open(id: DeskId, signal: AbortSignal): Promise<DeskPaths>   // starts it if needed; throws DeskError with a sentence
  used(id: DeskId): void                                      // keeps it from going off
  stop(id: DeskId): Promise<'gone' | 'unconfirmed'>
  close(): Promise<void>
}
```
`runtimes/score/tools/types.ts`: `CheckedCall` gains one kind:
```ts
| { tool: 'browser'; desk: 'own' | 'shared'; action: BrowserAction; site: string /* hostKeyOf of the page it acts on, or opens */ }
export type BrowserAction = { do: 'open'; url: string } | { do: 'read' | 'look' | 'back' } | { do: 'scroll'; by: number }
  | { do: 'click'; ref: string; target: string } | { do: 'type'; ref: string; target: string; text: string; enter: boolean } | { do: 'key'; key: BrowserKey }
```
`Place.sandbox` gains `'desk' | 'shared-desk'`: where a browser call runs is a fact of the call, stored with its card. `ToolResult` gains `picture?: { mediaId: string }`. Every `switch` over `tool` now fails to compile until 6 has handled it; to keep `v2` green the lead adds the `browser` branch in each with "not available" until 6.

## Part C: the migration (next free number)
```sql
ALTER TABLE agent_profiles ADD COLUMN screen INTEGER NOT NULL DEFAULT 0 CHECK (screen IN (0, 1));
CREATE TABLE score_desks ( -- one row per started box, until it is known to be gone
  id TEXT PRIMARY KEY, desk TEXT NOT NULL, pid INTEGER, process_start TEXT, unit TEXT,
  started_at TEXT NOT NULL, gone_at TEXT, CHECK ((pid IS NULL) = (process_start IS NULL))
) STRICT;
CREATE UNIQUE INDEX score_desks_open ON score_desks(desk) WHERE gone_at IS NULL;
```
**The same migration rebuilds `approvals`:** 0118 allows `place.kind` only `docker` or `local`, so "In the shared browser, with your sign-ins" would have no stored fact behind it. New: `docker`, `local`, `desk`, `shared-desk`; every other column, row, CHECK and index as it is on that day, **and its trigger `approvals_score_decided_once`**, which a rebuild drops. The first line is `-- migrate: foreign_keys=off`, as in 0118.
`score_sandboxes` isn't used: its rows belong to a run, a desk outlives the turn. `bot_takeovers` (0104) stays as it is; `agent_id` may be `shared`. If R7's rebuild of `agent_profiles` lands first, add the column there instead.

**Contract:** `ApprovalPlaceSchema.kind` takes the four places by a schema of its own; `SandboxKindSchema` stays `docker | local`, because it is also the setting of an agent, and no agent may be set to a desk. `AgentProfile` and its patch gain `screen: boolean` (no password: it opens nothing without a card); the six `bot-screen` routes keep paths and shapes; new `/api/shared-browser` with the same six below it; `GET /api/settings/sandbox` gains `desk: { ready, reason }`; `WatchFrame` unchanged (surface `browser` exists).

## Tests
Migration on an empty and a used database: every approval, grant and tool run as before, a decided row still can't change (the trigger), each of the four places is accepted and a fifth refused, `foreign_key_check` empty; a second open row for one desk is refused; schemas; an older tab ignores the new fields.

## Invariants
`R6-1a`: one desk has at most one open box (PROVEN (database)). `R6-1b`: a browser call can't be run where nobody handles its kind (PROVEN (types)). `R6-1c`: a browser card says where it runs from its own row (PROVEN (database) for the value).

## Bugs that could come back
A new kind that one place forgets (`docs/bugs/v2.md` row 31); a program probe that finds a name and not a program that runs (R2-11's probe rule: run it, don't look for it).

## Out of scope
Product code for the box, any page of the internet, cua-driver.

**Done when** the seven answers are written down with numbers, the owner has seen them, and 2-5 compile against part B.

**Rules:** the block at the end of `RT.R6-0-overview.md`, word for word; part A is the lead's exception.
