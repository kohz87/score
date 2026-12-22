# RT.U1-2 — One-line steps

Read `RT.U1-0-overview.md` first. **Goal:** every tool call in a chat is one line that opens on click, and consecutive calls read as one
group in the agent's colour. Depends on no other task; touches only `apps/web/src/routes/chat/` and its e2e, so it can run beside any of
them. `bold/room/bold-room-messages.css:169` gives `.chat-card` a border and background in the room; leave that file alone and reset
both on `.chat-step` in `chat-steps.css` with a more specific selector.
**Prototype:** `chat.js` `stepsHtml()`; `style.css` lines 114–123; the room "Release notes 2.4", one step open, one group working.

**Not in the data, so not drawn:** time per step and tokens per group (the contract's tool part has neither). Never estimate them.

## Part A: new files (Haiku; complete as written)

A tool part is `ToolPart` from `./message-item-types.ts`: `{ kind: 'tool'; tool: string; args: string; result?: string | null;
status: 'running' | 'ok' | 'error'; callId?; parentCallId?; subagent? }`. A message's parts are `MessagePart[]` from
`@score/contract`, told apart by `kind`.

`apps/web/src/routes/chat/step-model.ts`, pure:
```ts
/** The short verb shown in the 66px column. */
export function stepVerb(tool: string): string
/** For each part index that is a drawn tool call: where it sits in its run of consecutive calls. */
export type StepPlace = { first: boolean; last: boolean; count: number; running: boolean }
export function stepPlaces(
  parts: readonly MessagePart[], hidden: ReadonlySet<MessagePart>, live: boolean,
): ReadonlyMap<number, StepPlace>
```
- `stepVerb`: compare case-insensitively, after cutting everything up to the last `__`. `read, read_file, view` → Read; `edit,
  multiedit, patch, apply_patch` → Edit; `write, write_file` → Write; `bash, shell, exec, terminal, command` → Command; `grep, glob,
  search, search_files` → Search; `websearch, web_search, webfetch, web_fetch, fetch` → Web; `task, agent` → Agent. Anything
  else: the cut name with `_` and `-` as spaces and a capital first letter; an empty name gives "Step".
- `stepPlaces`: a run is a stretch of parts with `kind === 'tool'`. Hidden parts are skipped: they neither appear nor break a run. Any
  other kind breaks it. `count` is the run's length; `running` is true when `live` and any call of the run has status `running`.

`apps/web/src/routes/chat/StepHead.tsx`: `export function StepHead(props: { name: string; color: string; place: StepPlace })`
renders `<div className="chat-step-head">`: `<b style={{ color }}>` with the name, then "working" with
`<span className="chat-step-spin" aria-hidden />` or "done", then " · N steps" ("1 step" for one).

`apps/web/src/routes/chat/chat-steps.css`: row `.chat-step` has `border-left: 2px solid var(--step-color)`, `padding: 3px 0 3px 14px`
(the space between rows is inside the padding, so the line is unbroken). Summary line: flex, gap 10px, min-height 34px, padding 7px
12px, radius 10px, 1px `var(--line)`, background `var(--panel)`, 13px; hover `var(--field)`. Mark 14px wide; verb 66px, mono, 500,
ellipsis; target `flex: 1; min-width: 0`, one line, ellipsis, `var(--ink2)`; chevron `var(--muted)`, "›" closed, "⌄" open. Detail: 12px
mono, padding 10px 12px, radius 10px, background `var(--bg)`, 1px `var(--line)`, `white-space: pre-wrap`, `overflow-wrap: anywhere`,
max-height 420px, scrolls. Spinner 12px ring, 1s linear; under `prefers-reduced-motion: reduce` it does not turn. On coarse
pointers a line is at least 44px high. `summary::-webkit-details-marker` hidden, `:focus-visible` outlined.
Borders use `var(--chat-card-border)` where this says `var(--line)`: it is a theme token people can set in the Customizer. Every other
colour has a fallback (`var(--panel, var(--card))`), because classic pages draw these parts too.

`step-model.test.ts`: examples for each verb group plus the properties under Tests.

## Part B: edits (Sonnet)

1. `MessageToolCard.tsx`: keep `<details>` (keyboard and screen readers work without code), its classes (`chat-card chat-tool
   chat-tool--<status>`, `chat-tool--subagent`) and the `expansion` logic. The summary becomes: mark (✓ in `--ok`; spinner while
   running; ✕ in `--bad` on error), verb, target (`part.args` on one line), chevron. The full tool name goes in
   `<code className="chat-tool-name">` inside the opened detail and in the summary's `title`. The status word stays in
   `.chat-tool-status`: visible for Failed, visually hidden for Done and Running.
2. `MessageItem.tsx`: compute `stepPlaces(message.parts, nesting.hidden, message.streaming)` once per render and pass each tool part its
   place; before a part with `first`, draw `StepHead` with the agent's shown name and `agentTextColor`. **Do not wrap a run in a
   new element** and do not change `partKey`: a wrapper would remount the cards when a part is inserted before them, and an opened
   step would close.
3. `MessageParts.tsx`: pass the place through. A sub-agent's nested calls use the same line inside the open detail, without a head.
4. `chat-markdown.css`: remove the `.chat-tool` and `.chat-card > summary` rules the new file replaces; keep those `chat-thinking` and
   others still use (list each removal with its search).
5. "Expand all" stays for three calls or more.

Unchanged: approval, question, plan, file, image, review and notice parts. A call that never reported back in a finished reply still
shows as done (existing rule).

## Tests

- Properties (fast-check, numRuns ≤ 200): for any list of parts and any hidden set, (a) the map's keys are exactly the drawn tool parts;
  (b) every run has one `first` and one `last`; (c) `count` equals the run's length; (d) with `live` false nothing is running;
  `stepVerb` never returns an empty string for any input.
- Regression (component): an opened step stays open when a text part is inserted before it and when the reply finishes.
- E2E `e2e/v2-steps.spec.ts` at 1440, 1000 and 390px, dark and light: a closed step is one line (height ≤ 44px); long arguments are cut
  with an ellipsis and don't widen the chat; Enter and Space open and close it; with reduced motion the spinner has no running animation.
- Existing `bold-room-chat.spec.ts` and `coding-subagent.spec.ts` keep their assertions (`details.chat-tool`,
  `.chat-subagent-calls`). `themes-protection-*` pass unchanged.
- Measure: time to render one message with 200 steps, before and after, in the report.

**Ledger:** "a step's open state survives parts being inserted before it" and "one head per run of steps", with their tests.

**Done when** a long working reply reads as single lines like the prototype at the three widths in both themes, opening one shows its
arguments and result, and no time or token figure is made up.

## Rules (all RT.U1 briefs)
Follow AGENTS.md, licensing rules included. Files under 450 lines, tests too. Keep `docs/CODEMAP.md` accurate for every file or
folder added, moved or removed. Every fixed bug keeps its property or regression test; a new one gets a test that fails without
the fix and a row in `docs/bugs/v2.md`. Write each implicit invariant into `docs/invariants/v2-runtime.md`, proven or with its
counterexample. No persona names (use lead, builder, reviewer, designer). No new dependency; if one seems needed, stop and name it with
its licence (MIT, Apache-2.0, BSD or ISC). No network in tests, no live Hermes, no `SCORE_E2E_DEV=1`, and never run the real
hermes, claude or codex. Never call `fc.configureGlobal`; keep numRuns modest. Don't change `docs/API-CONTRACT.md`,
`docs/ARCHITECTURE.md`, `packages/contract`, `apps/server`, `hermes-plugin` or any protected card. Never weaken a test. Don't
commit, `git stash`, `pkill` or `killall`; don't touch ports 8740/8741; never read `~/.hermes`, `~/.score`, `~/.codex`, `.env`
or `auth.json`. Coders run `pnpm lint`, `pnpm format:check`, `pnpm typecheck` and `pnpm structure:check`; the lead runs the tests.
Report: files changed, lines added and removed, measured time of what changed, check results, differences from the prototype, open questions.
