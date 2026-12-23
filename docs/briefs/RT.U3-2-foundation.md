# RT.U3-2 - Foundation: contract and tables

Read `RT.U3-0-overview.md` first. **Goal:** tasks 3 to 7 can start.
**Size 1 h. The lead. Review: full** (migration). Starts after 1 has passed its review and RT.R6-1 is merged.

## Part A: new files

**1. `packages/contract/src/apps.ts`**
- `AppSummary`: `id`, `name`, `from: { roomId, title }|null`, `madeBy` (agent), `version`, `waiting` (a version nobody accepted yet, or null), `refresh`, `asksModel`, `updatedAt`.
- `AppDetail`: the summary, `versions: { n, by, at, note, state }[]`, `limits: { tokensPerDay, moneyPerDay|null }`, `today: { tokens, cost|null, calls, unknown }`, `problems` (what of the page won't work, in words).
- `AppRefresh`: `never` | `on_open` | `{ job: id }` | `{ recipeSchedule: id }`.
- **Messages** (`AppMessageIn`, `AppMessageOut`), the only words the frame may use:

| From the app | To the app |
|---|---|
| `ready` | `data {data, at}` |
| `save {state}` (at most 64 KB of JSON) | `state {state}` |
| `ask {id, prompt}` (at most 16,000 characters) | `answer {id, text}` or `refused {id, reason}` |

**2. Migration, next free number, `NNNN_apps.sql`** (`STRICT`)
- `apps`: `id`, `name`, `room_id` (no foreign key; a deleted chat leaves the app), `made_by`, `current_version`, `refresh` (JSON), `asks_model` 0 or 1, default 0, `tokens_per_day` default 100000, `money_per_day` nullable, `data` (JSON, at most 1 MB), `data_at`, `data_by`, `state` (JSON), `created_at`, `updated_at`, `deleted_at`.
- `app_versions`: `(app_id, n)` primary key, `html` (text, at most 2 MB), `sha256`, `by_kind`, `by_id`, `run_id`, `note`, `made_at`, `state CHECK (state IN ('waiting','accepted','declined'))`. A trigger lets nothing but `state` change, and that once, from `waiting`. Another lets `current_version` name only an accepted version of the same app.
- `app_calls`: `id`, `app_id`, `day`, `status CHECK (… 'reserved','done','failed','unknown')`, `reserved_tokens`, `tokens`, `cost_usd` nullable, `model`, `at`, `ended_at`. A row of its own table, because `model_calls` belongs to runs and allows only `turn` and `compact`.
- The page's text lies in the database, not in the media store: that one removes files unused for 30 days (`media/store.ts`), and a version must stay.

## Part B: edits
1. `packages/contract/src/stream.ts`: `app.upserted` (the summary) and `app.data.changed` (`id`, `at`; the data is fetched). `index.ts`.
2. `docs/API-CONTRACT.md`, a new section "Apps":

| Endpoint | Does |
|---|---|
| `GET /api/apps`, `GET /api/apps/:id` | list; one |
| `POST /api/apps` | from a file of a chat: `{ roomId, messageId, file, name }`; idempotent |
| `PATCH /api/apps/:id`, `DELETE` | name, refresh, asking, limits; delete |
| `POST /api/apps/:id/versions` | a new version from a file of a chat |
| `POST /api/apps/:id/versions/:n/{accept,decline,restore}` | use it; no; go back to it |
| `GET /api/apps/:id/versions/:n/page` | the page (task 1's `sendApp`); `?still=1` never with scripts |
| `GET /api/apps/:id/data`, `PUT …/state` | what the frame gets and saves |
| `POST /api/apps/:id/refresh` | now |
| `POST /api/apps/:id/ask` | one question to a model |

All need a paired browser or this computer's person (`humanGuard`), the page too.

## Tests
Contract round trip; forward on an empty and a filled home; each CHECK and trigger against its counterexample.

## Invariants
`U3-2a`: a version's text never changes (PROVEN (database)). `U3-2b`: an app's current version exists and was accepted (PROVEN (database): trigger). `U3-2c`: a new app doesn't ask a model (PROVEN (database): default).

## Out of scope
Apps shared with others or outside Score.

**Done when** 3, 4, 5, 6 and 7 type-check against it.

**Rules:** the block at the end of `RT.U3-0-overview.md`, word for word.
