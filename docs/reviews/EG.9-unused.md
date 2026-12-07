# EG.9: unused code, with proof

Owner, 2026-12-07 (docs/PLAN.md, EG): "delete half the codebase without breaking anything". Method: AGENTS.md "Audit before
you split or clean up", decision 171. Honest result up front: the codebase is far cleaner than the ask. Nothing close to half
is unused; what was provably dead is removed (about 1,100 lines, of which about 640 are dead CSS and 290 a retired classic
settings component), and the rest is listed below with the reason it stays.

## How the audit was done
- **Import graph.** A throw-away script (TypeScript compiler API, not committed; run from /tmp) built the module graph of
  apps/server, apps/web, packages/contract, e2e and scripts (the same tsconfigs `pnpm typecheck` uses, plus `apps/server/scripts`),
  with static imports, `export … from`, `export *`, `import()` and `new URL('./x', import.meta.url)` (the knowledge extract
  worker). Every export was matched to its importers, split into production files and test files.
- **Reachability.** Breadth-first search from the production roots (server `index.ts`, `knowledge/extract-worker.ts`,
  `apps/server/scripts/*`, web `main.tsx`, `vite.config.ts`, `scripts/*`), over production edges only, plus CSS reached through
  `import './x.css'` and `@import`. 2,920 files, 8,423 exports.
- **Fixpoint.** After each removal batch the graph was rebuilt until it found nothing more (removing `ProvidersSection`
  orphaned nothing further: its panels are used by `ModelProvidersCard`).
- **CSS.** Every `.class` in apps/web CSS was searched for in all `.ts/.tsx/.html/.mjs/.json` files (not docs), apps/server/themes,
  docs/THEMES.md and `styles/protected.css`. Classes with `--`/`__` modifiers, `is-`, `cm-` and `tok-` are built dynamically and
  were kept; so were `runs-on-*` (`BoldRunsOn`/`BoldSecurity` build `runs-on-${…}`), `ws-screen-*` (`WorkspaceBrowser`),
  and `bold-run-request`, `bold-approval`, `bold-question` (`PinCards` builds `bold-${variant}`).
- Also checked: dependencies (every package.json dependency is imported), screenshot baselines (80 PNGs, each one matches a
  `toHaveScreenshot` name or template in its spec: no orphans), skipped tests (one `test.skip` conditional on pairing links, one
  `skipif` on `os.fork`: conditional, kept), the size-exception list (all six files are still over 450 lines, so all six stay; their
  recorded `lines` are a little above today's counts, harmless), Python in hermes-plugin (no top-level function or class
  without a reference), duplicate function bodies (hashing every production function of five lines or more).

## Removed, with proof
| Item | Proof |
|---|---|
| `ProvidersSection` component and its `UsedBy`/`statusText` (apps/web/src/routes/settings/ProvidersSection.tsx, 304 → 17 lines; `isLocalProvider` and `providerAction` stay, `ModelProvidersCard` imports them) | No importer of the name anywhere (src, tests, e2e). The classic shell was removed in decision 132 (docs/PLAN.md P2); the bold Settings uses `ModelProvidersCard`. No test renders it. |
| `roomQuery` and the `RoomSnapshotSchema` alias it alone used (routes/chat/queries.ts) | Zero importers; the other matches in a grep are local variables named `roomQuery` in `BoldFirstRun.tsx`. |
| `prefersReducedMotion` in `data/use-media.ts` | Zero importers of that file's copy. Callers import the same-named function from `motion/motion.ts` (a duplicate, see below). |
| `effortButtonLabel` (bold/efforts/effort-model.ts) | One match in the whole repo: its definition. |
| `useMenu` in `themes/layout.ts` | Zero importers; the `useMenu` the bold room uses is `bold/room/menu-primitives.tsx`. |
| `MAX_FILES` in `server/src/themes/package.ts` | Zero importers (other `MAX_FILES` are separate local constants). |
| `jsonResponse` in `bold/quota/quota-test-data.ts` | Zero importers; the other test files import their own copies. |
| 11 `…PublicMethods` type aliases at the end of `domain/orchestration/executor-*.ts` | Zero references (the runtime uses `OrchestratorPublicMethods`, built in `executor-runtime.ts` from the method classes directly). |
| 36 unimported names in re-export lists of facade files (`watch-frames`, `approvals`, `reports`, `coding-socket`, `unit-backend`, `RoomMenus`, `RunDecisions`, `agent-tab-queries`, `editor-commands`, `EditorToolbar`) | Each name has no importer in production, tests, or e2e (checked through barrels too). The originals stay exported from their own files. |
| `formatSize` in `routes/chat/attachments.ts` | Duplicate: a byte-for-byte identical body to `formatBytes` in `routes/knowledge/knowledge-files.ts`; its two callers (`DocumentChips`, `DocumentPreview`) now import `formatBytes`. Output unchanged. |
| 93 CSS rules and 110 selectors in 16 CSS files (bold-thread-*, bold-room tabs/filters/tools, phone chat bar, subagents card grid, plugin-cards grid, recipes columns, chat side card, …) | Each selector contains a class that appears in no source, test, theme or doc file. Rules whose selector list mixed live and dead classes lost only the dead selectors. The `:is(…)` theme-variant lists in `bold-shape.css` and `themes/variants.css` still name a few dead classes; left alone (a no-match name in `:is()` is harmless and those lists are a theme contract). The commit that retired most of the markup: 1322e1b4 ("old non-merged stream, job tabs, thread and job-fold code removed"). |

Everything above was verified with: `pnpm lint`, `pnpm format:check`, `pnpm typecheck` (all packages), `node scripts/structure-check.mjs`, and
the web vitest folders that touch the changed files (styles, themes, settings, chat, room, quota, efforts, knowledge,
orchestrations, agent-more, components, data), the server `test/domain`, `test/orchestration` and `test/http` folders: all pass.

## Listed, not removed (the brief's rule 2, AGENTS.md "used only by tests is not unused")
- **Test support in production folders**, loaded only by tests: all `*-helpers.tsx`, `*-test-utils.tsx`, `*-fixtures.ts`,
  `*-test-data.ts`, `quota-stub.ts`, `stream-helpers.ts`, `motion/test-support.ts`, `styles/contrast-pairs.ts`,
  `components/shape-raster.ts` (34 files, reached by no production edge).
- **Components and functions only tests use** (372 exports): `DeleteCard` (decision log 2026-11-10 AT: kept on purpose, used by
  agent-more-identity.test), `WatchStage`, `NewOrchestrationDialog`, `TerminalButton`, the `reset*` hooks (`resetLook`,
  `resetArrivals`, …), `history-reset.ts` (the freeze reset: only tests import it here, no retirement proof, so kept),
  `plannedQueries`, `resetRenameSupport`, `applyHostPassword`, …. Whole list: re-run the audit script.
- **Entry points** nothing imports: `knowledge/extract-worker.ts` (a `new URL` worker), `apps/web/src/main.tsx`,
  `vite.config.ts`, `scripts/load-test.ts`/`load-server.ts` (`pnpm load-test`), `scripts/perf/*`, `apps/server/scripts/*`.
- **Dynamic / convention**: coding fixtures `apps/server/test/fixtures/coding/*.jsonl` (64 files, loaded by scenario name through
  `coding-fixtures.ts`), the e2e snapshots, the fake adapter scenarios.
- **Manual verification tools**: `scripts/compare/11.*`, `scripts/bold-team-compare.mjs`, `scripts/bold-library-compare.mjs`,
  `scripts/make-pwa-icons.mjs`: no script, CI job or doc *runs* them, but each is a documented manual design check
  (docs/CODEMAP.md, "not part of `pnpm e2e`") and the briefs name them. Retiring them is the owner's call, about 2,600 lines.
- **591 exports used only inside their own file** (319 server, 268 web): dropping `export` saves no lines, so not done.
- **Dynamic CSS**: the 100-odd `--modifier` classes without a literal in source (orch-node--*, orch-edge--*, watch-marker--*,
  chat-review--*, …) are built from data values.
- **No-touch zones** (open questions for the lead, not removed): in `apps/server/src/hermes/live/`: `model-settings.ts`
  `fallbackText` (zero callers; a private method of the same name in `profiles.ts` is a different thing), and 21 re-exported names
  nobody imports in `bot-screen.ts`, `settings.ts`, `live-port.ts`, `updates.ts`. Nothing in `packages/contract/src` or the migrations was
  touched.
- **Duplicates found but kept:** `post()` (identical in `orchestration-queries.ts` and `hermes-update-queries.ts`; 53 inline
  `Idempotency-Key` POSTs in all: a shared helper in `data/api.ts` is worth its own change); `syncDirectory`/`syncDir`
  (`history-reset.ts`, `media/store.ts`; `history-reset.ts` is meant to stand alone); `antigravityGroupOf` (server
  `quota-floor.ts`, web `quota-view.ts`: web cannot import the server, and the shared home would be `packages/contract/src`, off limits);
  `formatBytes` in `knowledge-images.ts` (differs: at least 1 KB); `formatImageSize` (server) = `formatBytes` (web); `onKeyDown` and
  `reduce`/`decide` wrappers of five lines in two files each; `jsonResponse` helper in two test helper files; `prefersReducedMotion`
  (`motion/motion.ts` is the one left; the other was dead).

## Measurement
Lines (non-blank included) of tracked and new files, `.ts .tsx .css .py .mjs .js .sh`; "tests" are `*.test.*`, `test/`, `tests/`, `test_*.py`, and all of e2e.

| Package | Source before | Source after | Tests before | Tests after |
|---|---|---|---|---|
| apps/server | 756 files / 105,225 | 756 / 105,114 | 636 / 107,638 | 636 / 107,638 |
| apps/web | 1,074 / 133,139 | 1,074 / 132,171 | 381 / 53,143 | 381 / 53,143 |
| packages/contract | 47 / 8,973 | 47 / 8,973 | 58 / 6,579 | 58 / 6,581 (*) |
| hermes-plugin | 22 / 3,811 | 22 / 3,811 | 24 / 4,569 | 24 / 4,569 |
| scripts | 56 / 5,924 | 56 / 5,924 | 2 / 221 | 2 / 221 |
| e2e | 0 | 0 | 204 / 28,926 | 204 / 28,926 |

No file was deleted, so the file counts do not move; **net −1,079 source lines** (server −111, web −968). (*) the +2 is
`packages/contract/test/fast-check-seed.ts`, which was already edited in this worktree when I began; it is not part of this task.
