# RT.R2-13 - Screens: providers and keys, an agent's engine and model

Read `RT.R2-0-overview.md` first, then RT-runtime 2.5 and 5.3, and the briefs RT.U1-7 and RT.U1-8. **Goal:** everything R2 does can be done and seen in the browser.
**Review: full:** the key panel is a protected surface. Starts when 12, RT.U1-7, RT.U1-8 and RT.R1c are merged: all three change the same pages. Read the files as merged; names below are today's. Paths are under `apps/web/src/`.
**Prototype (binding):** `docs/design/v2/prototype/setup.js`, `SETV.connections` (cards "Engines" and "API endpoints"); `watch.js`, `V.team` (cards "Profile" and "Runs on") and `ACT.addagent`; `style.css` as U1-7 lists it.

## Part A: new files (Haiku)
In `bold/providers/`: `provider-queries.ts` (the routes of tasks 6 and 10), `EnginesCard.tsx`, `EndpointsCard.tsx`, `EndpointForm.tsx`, `KeyPanel.tsx`, `PricesCard.tsx`, `providers-model.ts` (pure: words, states, which prices a form asks for), one CSS file. In `bold/agent-page/`: `ScoreProfileCard.tsx`,
`RunsOnScoreCard.tsx`, `ModelPicker.tsx`, `profile-queries.ts`.

**1. Settings, Connections.**
- **Engines:** a table with Score runtime ("API keys below"), Codex ("Sign in with ChatGPT, inside Codex"), Hermes ("Current engine, while the move happens"), each with its state in words. Below: "Your ChatGPT plan is used only through Codex. Score never reads its login."
- **API endpoints:** a row per provider: name, address in mono, kind, the key's state, Remove. Key states: "Key …a1b2"; "Key …a1b2, from the environment" (no change or remove); "No key"; "Add this key again" (`unreadable`); "The key from the environment is for another address" (`env_other_origin`, and its own words for
  `env_no_origin`). Remove while in use: the agents are named, and nothing is removed.
- The add form: name, address, kind. "xAI API", OpenRouter and NanoGPT are presets that fill address and kind. A `local` address shows: "The key and the chat then cross the network unprotected." The id is made from the name and shown.
- **Saving the endpoint and saving its key are two steps:** the form saves the endpoint, then opens the key panel. The prototype draws one row with the key in it; the key needs a password and the list of readers, so this difference is reported.
- **Prices:** "Prices from <date>", updated daily or not (switch), Check prices now, how many are held, the last problem. For an endpoint with `pricing: person`: a small form per model, in USD per million tokens, filled from `GET /api/model-providers/:id/prices`. "Free" only for a local one.
- Today's Hermes providers card stays as it is, under the title "Hermes providers", until R7.

**2. `KeyPanel`** (`data-protected="block"`, as today's key panel in `ModelProvidersCard.tsx`):
- Key (`type="password"`, `autocomplete="off"`), security password, and **who could read this key**, from `key-readers`: "These agents run as your account and could read this key: lead (Hermes), reviewer (Codex)." with **one tick for the whole list**, "I accept that". Without readers there is no tick, and the line says "No agent can read it."
- Save stays off until key, password and tick are there. On `readers_changed` the new list is shown, the tick is cleared and the key stays in the field. After success, and when the panel closes, key and password leave the state at once. Neither is ever in a query cache, an address, a log or a message.
- Every theme and custom look shows the whole panel. It goes into the protected list and its test (`styles/protected.css`, `styles/protected.test.ts`); it is not a fixed element.

**3. Agent page of a Score agent.**
- **Profile:** Persona ("who it is and how it talks") and Instructions ("how it works and what it reports"), each with its own revision, one Save. Over 32 KB: "Long texts cost tokens in every turn." Over 256 KB Save is off with the reason. On 409: "This text was changed somewhere else", both versions shown, and the person picks; what was typed is never lost.
- **Runs on:** the engine **as text** ("Score runtime · API key"; it can't be changed in R2), provider and model (`ModelPicker`: the provider's list, or a name typed in when the list can't be read), effort, and up to 3 fallbacks in order with Remove and Add. "Uses an API key from Settings, Connections." A provider without a usable key says so here, with a link.
- Sections a Score agent lacks follow RT.R1c: one plain line. No sandbox, network, workspace or rewind control is drawn.

**4. Add agent** (`BoldAddAgent.tsx` as merged): the engine list offers Score runtime with "Direct chats only for now", then provider and model. Without a provider: a link to Settings instead of a dead form.

**5. Chat and Reports.**
- A failed reply shows the server's sentence and Retry. The "oldest turns were left out" line is ordinary text. In a Score agent's chat the model picker lists the agent's providers' models; no Compact; no Rewind, only "hide in Score".
- Room, team, job and workflow pickers list a Score agent, not selectable, with "Direct chats only for now".
- Reports: "$0.02, 9 runs not known" from `spendUnknownRuns`, per agent and in the total; never $0 for an unknown cost. `BoldUsageAgentTable.tsx` and `BoldUsageSpendFigure.tsx`.

## Part B: edits (Sonnet)
`BoldSettings.tsx`, `BoldAddAgent.tsx`, `BoldAgent.tsx`, `connections/ModelProvidersCard.tsx` (title only), the Usage files above, `agent-page/persona-model.ts` (the `score` case if U1-7 didn't add it: the pair of texts), the pickers' reason text, `styles/protected.css` and its test, `e2e/` fixtures. Nothing in the server or contract: a missing
field is reported.

## Limits and errors
Fields have the contract's limits. Every error word of tasks 6, 8 and 10 has its own sentence next to the field it is about; an unknown one shows the server's message. No engine's name is compared (`scripts/engine-comparisons.test.mjs`, web counts): ask `ENGINE_CAPABILITIES`.

## Tests
- Unit: `providers-model.ts` exhaustive over key source, problem and kind; `KeyPanel`: Save off without each part, `readers_changed`, nothing of the key left in the DOM, the query cache or storage after success, failure and close; two editors of one text; Reports' words for known, unknown and mixed.
- **Property:** a random order of readers changing, ticks and Save: a request is sent only with the list the person was looking at when they ticked.
- E2E `v2-providers.spec.ts` (fake mode, a home of its own): add an endpoint, a key with password and tick, see only its last four characters after a reload; make a Score agent, talk to it, see its cost in Reports; remove the endpoint while it is in use; change a text in two tabs. Three widths, dark and light, reduced
  motion, keyboard only, visible focus, no sideways scroll.
- The panel under a custom look that tries to hide it, as `themes-protection-*` does for the others.
- `themes-*`, `sign-in`, `bold-settings*`, `bold-agent-*`, `coding-agents` and `settings-pages` keep their assertions. The lead takes the new screenshots and compares the screens with the prototype.

## Invariants
`R2-13a`: the key panel always shows every agent that could read the key before it can be saved (PROPERTY-TESTED). `R2-13b`: a typed key is nowhere in the page after the panel closes (PROPERTY-TESTED). `R2-13c`: no control is drawn for what the Score engine lacks (PROVEN (exhaustive) over `ENGINE_CAPABILITIES`).

## Bugs that could come back
A key left in form state after a failed save (`ModelProvidersCard.tsx`, "The key leaves state whether or not the server took it"); a retried create that makes two (`fixed-bugs-6` #47); a theme hiding a protected card (`themes-consent-*`).

## Out of scope
Changing an engine (R3), tools and permissions of Score agents, Usage limits and Computer in Settings, any server change.

**Done when** the owner can add a key, make a Score agent, talk to it and read its cost without the API, at three widths in both themes, and the prototype's differences are listed.

## Rules (all RT.R2 briefs)
Follow AGENTS.md, licensing included, and RT-runtime 16. Files at most 450 lines, tests too. No persona names: use `lead`, `builder`, `reviewer`, `designer`. No new dependency.
Never weaken, skip or delete a test of a fixed bug; a new bug gets a test that fails without the fix. Property tests use fast-check with modest `numRuns`, never
`fc.configureGlobal`. No network and no real key; never read `~/.score`, `~/.hermes`, `~/.codex`, `.env`, `auth.json` or any secret file; never run `scripts/score`, `hermes`,
`codex` or `claude`; leave ports 8740, 8741 and 8790 alone; no `pkill`, `killall`, `git stash`, commit or push. Don't edit the server, the contract, `docs/API-CONTRACT.md` or
`docs/ARCHITECTURE.md`: say what is missing. Don't edit `docs/CODEMAP.md` or the two ledgers: put the exact lines in the report and the lead adds them in the same change.
Coders run `pnpm lint`, `pnpm format:check` and `pnpm typecheck`; the lead runs the tests.
**Report:** files changed, lines added and removed, measured time of what changed, check results, map and ledger lines, open questions.

