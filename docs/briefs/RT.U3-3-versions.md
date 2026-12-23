# RT.U3-3 - Store, "Save as app", versions

Read `RT.U3-0-overview.md` first, then how `http/media.ts` and `http/workspace.ts` find the file of a chat. **Goal:** apps are kept, changed and brought back, and an old version is never lost.
**Size 2 h. Review: full** (stored data). Starts after 2. Beside 4. New files under `apps/server/src/apps/`.

## Files
**1. `store.ts`**, the only SQL on `apps` and `app_versions`: list, read, create, patch, remove, `addVersion`, `accept`, `decline`, `restore`.
- **From a file:** Score reads the bytes itself, from the file the message names, through the same readers and rights as the panel. The browser never sends HTML. A page typed into the chat (`kind: 'typed'`, message and block) is read by `typedBlockOf`; a drawing is refused. Only `text/html`, at most 2 MB, valid UTF-8.
- Name: from the file's name, without ending and with spaces ("standup timer"); a double gets " 2". At most 80 characters, one line.
- `madeBy`: the agent of the message. A person's own upload: the chat's agent, else none, and "Change it by asking" then lets the person choose.
- The same text as the current version: no new version, "Nothing changed."

**2. `versions.ts`**, pure rules:

| Who makes a version | What happens |
|---|---|
| a person, "Save as app" or "Save as new version" | accepted at once |
| an agent (task 5's tool) | `waiting`; the running version stays |
| going back to version 2 while 4 runs | version 5 with the text of 2, note "Back to version 2". Numbers only grow |
| a second waiting one | takes the place of the first, which becomes `declined` |

Going back keeps data and saved state. At most 50 versions: older ones lose their text only when a person deletes them; at 50 a sentence asks for that.

**3. `problems.ts`**: turns `left` of `appPage` into sentences: "3 buttons use onclick, which doesn't work in an app. Ask designer to change it." They come with the save and stand in Settings. The text for the agent is in the draft of "Change it by asking".

**4. `http/apps.ts`**: all routes but `ask` and `refresh`. Writes through `ingest.submit`, events after them. `page` uses `sendApp` and stays `no-store`; an `ETag`, if ever added, includes whether scripts run (contract section 29). `POST /api/apps/check` reads a page as saving would, stores nothing and says what won't work.

**5. `tidy.ts`**: an app deleted 30 days ago goes with its versions. Until then "Undo" in the notice brings it back.

## Tests (`apps/server/test/apps/*.test.ts`)
- **Property:** random saves, agent versions, accepts, going back, two people at once, lost answers sent again: the current version is always an accepted one; no accepted text is lost; numbers grow by one.
- Save as app twice with one idempotency key: one app.
- Files: a link out of the folder, a name with `..`, one that changed between looking and saving (the etag of the preview is sent along: 412), an SVG called `.html`, 2 MB and one byte.
- A deleted chat, a removed agent: the app opens as before.
- An unpaired browser gets 401 on every route, the page included.
- Report: time of the page route for a page of 2 MB.

## Invariants
`U3-3a`: an agent's version runs only after a person accepted it (PROPERTY-TESTED). `U3-3b`: going back loses no version (PROPERTY-TESTED). `U3-3c`: what is saved is byte for byte the file the person saw (PROPERTY-TESTED).

## Bugs that could come back
A replaced file at the same path not seen as a change (`fixed-bugs-3` #23); reads open to an unpaired browser (NEW JOIN-7).

## Out of scope
Tools of agents (5), pictures of apps.

**Done when** the version property holds and "Save as app" works from an agent's folder and from an upload.

**Rules:** the block at the end of `RT.U3-0-overview.md`, word for word.
