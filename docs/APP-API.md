# The API of the Score app (`/app/v1`)

For whoever builds the app. The shapes are zod schemas in `packages/contract/src/phone-app.ts`, `phone-tasks.ts`, `phone-task-acts.ts`, `phone-shared.ts` and `phone-notes.ts`; their names stand below.
`apps/server/test/phone/made-up-phone.ts` is a small phone in Node that does all of this over real TLS, and
`apps/server/test/fixtures/phone/proofs.json` and `start.json` have worked examples of every byte string, without the private key: a signature is another one each time, so make your own to test yours. Decision 232.

Shapes here are a promise to installed apps: fields are added, never taken away and never given another meaning. An app
ignores fields and event names it doesn't know. An item of `GET /waiting` with an unknown `kind` is shown as "Open Score for this".

## The connection

- TCP to the door (default port 8797), IPv4, **TLS 1.3 only**, ALPN `http/1.1`. Then plain HTTP/1.1; no upgrade, no HTTP/2.
- Both sides bring a certificate. Nobody checks names, dates or an authority: **the key is what counts.** Score's certificate says
  `CN=local`.
- The phone pins Score's key: base64url (no padding) of SHA-256 over the certificate's SubjectPublicKeyInfo (DER). It equals `key` of
  the QR code, or the phone hangs up before it sends anything. In Android: an `X509TrustManager` that makes this comparison
  and nothing else, and a `HostnameVerifier` that accepts, because the key was compared already.
- The phone's own key is EC P-256, made in the Android Keystore, with a certificate the phone signs itself. Score keeps the public key.
- **Send that one certificate and nothing else.** Two are refused, so no attestation chain. Score takes one of up to 1 KB for certain; the Keystore's own for
  P-256 has 300 to 500 bytes. The first message of the handshake may have 4,096 bytes, and everything from there to its end 2,048. Whoever sends more is cut off.
  The first request doesn't count: it may follow at once, also in one packet with the end of the handshake.
- A phone Score doesn't know, or one that was removed, is cut off after the handshake without a byte of HTTP. With TLS 1.3 the
  phone's side of the handshake may look finished; the connection then closes before any answer. **Closed at once, without an answer, at both
  addresses means: not linked any more, or the door is shut.** Don't delete anything because of it; say so and offer to link again.
- At most 12 connections a phone; the oldest goes. A handshake has 10 seconds. An address may begin about 10 handshakes at once
  and 20 a minute until a linked phone has come from it. Wait 1, 2, 4 … up to 60 seconds between tries.
- Try the home addresses first, then the one outside. Use one connection for requests and one for the stream.

Every request carries `x-score-app: <build number>`, and since 0.4.1 `x-score-app-key`: the SHA-256 of the one certificate that signed the app, 64 small hex digits. It is left out when that isn't clear. It proves nothing and opens nothing; it only tells which newer app the phone could take. Every answer is JSON, but files and the stream. Errors are
`{ "error": { "code", "message" } }`; `message` is a sentence for the person. Go by `code`, and by the status for one you don't know:

| Status, code | Means |
|---|---|
| 400 `bad_request` | Score couldn't read it. The same again will fail again |
| 401 `not_linked` | the person removed this phone a moment ago |
| 403 `only_in_score`, `not_signed` | an approval or a command that can't be given here; the signature is wrong |
| 404 `not_found` | it isn't there (any more) |
| 409 `changed`, `conflict`, `key_used`, `only_in_score` | read again, then ask the person again |
| 409 `read_only`, `no_version`, `exists` | a note that can't be changed, deleted or named so from here |
| 409 `not_forgotten` | the words are still there, for somebody wrote them again just then: read the memory again and ask the person |
| 422 `not_possible` | this change of a note is made on the web |
| 409 `too_late` | a new task that waited too long: nothing was made. Ask the person when it should start |
| 413 `payload_too_large`, 415 | the file or the text is too large, or not a kind Score takes |
| 426 `app_too_old` | show the message; every route but `/hello` and `/update` answers this |
| 429 `busy` | three files are on their way, another phone gets the app, or too many saves; try again in a moment |
| 503 `knowledge_off` | Knowledge isn't on in this Score |
| 500 `internal`, 503 `closing` | try again later |

## Linking

The QR code is JSON, `LinkCodeSchema`: `{ v: 1, key, secret, link: ["192.168.1.20:40123"], home: ["192.168.1.20:8797"], outside: "home.example.org:41000" | null }`.
`secret` is 32 random bytes in base64url. It is good for 5 minutes and one phone. Never write it to a log or to storage.

`link` is a second, tiny listener. It exists while the code is on the screen, answers only addresses of the home network, and
knows one path, `/app/v1/link`. It takes a phone with any key.

1. The phone makes its two keys: one for TLS, one for approvals (see below). It connects to `link` and pins `key`.
2. `POST /app/v1/link`, `AppLinkRequestSchema`: `{ name, approval: { key, signature } | null, proof }`.
   - `S` is Score's SPKI (from the TLS handshake), `P` the phone's own, `A` that of the approval key (empty when there is none): 91 bytes each, DER.
     An SPKI uses the uncompressed point, as Android gives it.
   - `proof` = HMAC-SHA256(secret, canonical(`score link phone v1`, S, P, name, A)).
   - `approval.signature` = ECDSA(approval key, canonical(`score link approval key v1`, S, P, name, A)).
3. The answer, `AppLinkAnswerSchema`, is `{ nonce, proof }`. The phone checks `proof` = HMAC-SHA256(secret, canonical(`score link score v1`, S, P, name, A, nonce)).
   When it is wrong the phone stops and says that this isn't the person's Score.
4. Both show the number: the first 8 bytes of HMAC-SHA256(secret, canonical(`score link number v1`, S, P, name, A, nonce)) as an unsigned
   big-endian number, modulo 1,000,000, six digits, shown as `247 937`.
5. The phone asks `GET /app/v1/link` every second: `{ state: "asks" | "linked" | "refused" }`. After "linked" it forgets the secret and uses the door.
   The listener goes away about 10 seconds after the end; until then the phone that asked may connect again and hear how it was.
6. When the phone stops, it says `DELETE /app/v1/link` and gets the same shape. "refused": it was in time, and the code is worthless. "linked": the yes was
   faster, so it has to unlink itself with `DELETE /app/v1/device` at the door. Without a connection for 3 seconds, or silent for 10, it counts as stopped too.

A closed connection without an answer is a refusal; Score never says why. Five wrong proofs end the code.

**canonical(purpose, fields…)**: for the purpose and then each field, its length in bytes as 4 bytes big-endian, then the bytes. Text is UTF-8.
All base64url is without padding. Signatures are ECDSA with SHA-256 over P-256, as DER, in base64url (`SHA256withECDSA` in Android).

## Routes

| Route | Body or query | Answer |
|---|---|---|
| `GET /hello` | | `AppHelloSchema`: the version of the API, `update` (a sentence when the app is too old), `newest` (the app that Score has ready), `seq` and `epoch` for the stream |
| `GET /update` | | the bytes of that app; 404 when there is none |
| `GET /home` | | `AppHomeSchema`: the chat of the main agent, how much waits and works, and `results`: up to three tasks finished within the last day, by title |
| `GET /agents` | | `AppAgentsSchema`: name, role, `color`, `shape`, `state`, what it does now, and `noTasks`: why it can't be given a task, null when it can |
| `GET /chats` | | `AppChatsSchema`: chats with agents, rooms, team rooms; `last`: the last words as one line of up to 160 letters, or a file's name, with who said it and when, and `fromOthers` when some of the words are somebody else’s, whoever sent them: the app says so in the row; null in an empty chat. Only what `GET /chats/:chatId/messages` says too |
| `GET /chats/:chatId/messages` | `limit` (1 to 50), `before`, `topic` | `AppMessagesSchema`, newest first; `before` is the next page, null at the end |
| `POST /chats/:chatId/messages` | `AppSendRequestSchema` `{ key, text, files?, topicId?, home?, shared? }` | `AppSentSchema` `{ id, again }` |
| `POST /chats/:chatId/messages/:messageId/stop` | | 204: what this message started, or this reply, is stopped |
| `POST /chats/:chatId/messages/:messageId/add` | `AppAddRequestSchema` `{ agentId }`: the one in `add` of a line under this message | 204, also when it was added before. It joins the room and gets the message |
| `POST /chats/:chatId/read` | `{ messageId }`: the newest one on the screen | 204 |
| `GET /chats/:chatId/messages/:messageId/files/:n` | | the bytes of the file part with this `n` |
| `GET /chats/:chatId/messages/:messageId/drawn/:n` | | the bytes of the picture, drawing or page that the text names with this `n` (see "What a reply draws") |
| `GET /tasks/:taskId/drawn/:n` | `message`: the id of the result that was read | the same, for `result` of a task; 409 `changed` when it has another by now |
| `GET /waiting` | | `AppWaitingSchema`: approvals, questions, and lines for what only Score can answer |
| `POST /waiting/approvals/:approvalId` | `AppDecideRequestSchema` | 202 `{ state }` |
| `POST /waiting/questions/:questionId` | `{ answer }`: a text, or a list of options when `many` | 202 `{ state }` |
| `GET /tasks` | | `AppTasksSchema`: the board, in four columns, and `check`: what Settings says about looking at results |
| `POST /tasks` | `AppNewTaskRequestSchema` `{ key, title, text?, agentId?, when, check?, notAfter?, shared? }`, or with `start` and `after?` in the place of `when` | `AppSentSchema`; `notStarted`: it is there and couldn't be started |
| `GET /tasks/:taskId` | | `AppTaskDetailSchema`, with the message that is its result, and `starting`: what a Start signs |
| `POST /tasks/start` | `AppStartRequestSchema` `{ tasks: [{ id, digest }], now, signature }` | `AppStartedSchema`: for each of them `started`, `changed`, `moved_on` or `refused`, with a sentence |
| `POST /tasks/:taskId/change` | `{ text, seen }`: `seen` is the `changedAt` on the screen | 204; 409 when it moved on since |
| `POST /tasks/:taskId/act` | `AppActRequestSchema` `{ key, action, seen, text? }` | `AppSentSchema` |
| `POST /tasks/:taskId/edit` | `AppEditRequestSchema` `{ key, seen, agentId?, when?, check? }`: all of it at once or nothing | `AppSentSchema` |
| `GET /tasks/:taskId/files/:n` | `?message=` the id of the `result` that was read | the bytes of the file part with this `n` of its `result`, whichever chat it was done in; 409 `changed` when it has another result by now |
| `GET /reports` | `range=today\|7d\|4w`, `tz`: the phone's time zone | `AppReportSchema`: the figures of the page Reports |
| `GET /screens` | | `AppScreensSchema` `{ live, rest }`: the agents that have a screen, those in use first |
| `GET /screens/:agentId` | | `AppScreenDetailSchema`: the work that is shown (`run`, `title`), its steps, the number and size of the picture that is there now, the way to its chat or task, and `stop`; 503 `not_known` when Score can’t say who has control right now: that isn’t the end of the work |
| `GET /screens/:agentId/picture` | `size=small\|full`, `after`: the number of the picture the phone has | PNG, its number in `etag`; 204 while it is still the same one; 409 `not_shown` with `state`; 413; 429 `busy` |
| `POST /screens/:agentId/stop` | `{ key, run }`: the work on the screen | `{ state }`: `stopped`, or `stopping` when its engine hasn't said yet that it ended |
| `GET /settings/agents` | | `AppAgentsSettingsSchema`: who is paused since when, and what each runs on |
| `POST /settings/pause-all` | `{ seen }` | `AppAgentsActedSchema` `{ agents, left }`; no signature |
| `POST /settings/resume-all` | `{ seen, signature }` | the same |
| `POST /settings/agents/:agentId/pause` | `{ seen }` | the same; no signature |
| `POST /settings/agents/:agentId/resume` | `{ seen, signature }` | the same |
| `GET /settings/agents/:agentId/models` | | `AppAgentModelsSchema`: the models that can be chosen for one of Score's own agents; 409 `unsupported` for a coding agent |
| `POST /settings/agents/:agentId/model` | `AppModelRequestSchema` `{ from, seen, to, signature }` | `AppAgentsActedSchema` |
| `GET /notes` | | `AppNotesSchema`: folders, notes (the one that changed last first, 3,000 at most, then `more`), tags, how much each agent remembers, and the other files, which open on the web |
| `GET /notes/search` | `q`: words, and tags as `#tag` | `AppNoteSearchSchema`: 50 at most, each with the line it was found in, in pieces, and `count` of all |
| `GET /notes/one` | `path` | `AppNoteSchema` |
| `GET /notes/picture` | `path`, `etag`, `n` | the bytes of picture `n` of that very text; 409 `changed` |
| `POST /notes/save` | `AppNoteSaveRequestSchema` `{ path, etag, changes: [{ from, to, insert, picture? }] }` | `AppNoteSavedSchema` `{ etag, history }`; 409 `changed` with `etag` |
| `POST /notes` | `{ key, folder, title, text, from? }` | `{ id, nowHidden }`: its path |
| `POST /notes/tag` | `{ path, add?, remove? }` | `{ etag, tags }` |
| `POST /notes/move` | `{ key, path, etag, to }`: another folder, another name, or both | `{ path, etag, nowHidden }`; links to it are written anew |
| `POST /notes/delete` | `{ key, path, etag }` | `{ commit }`: with it the note comes back |
| `GET /notes/deleted` | | `AppNotesDeletedSchema`: of the last 30 days, 50 at most |
| `POST /notes/bring-back` | `{ key, path, commit }` | `{ path, etag, nowHidden }` |
| `GET /notes/versions` | `path` | `AppNoteVersionsSchema` |
| `GET /notes/version` | `path`, `commit` | `{ text }` |
| `POST /notes/restore` | `{ key, path, etag, commit }` | `{ etag, nowHidden }` |
| `GET /memory/:agentId` | | `AppMemorySchema`: what it remembers, a line each |
| `POST /memory/:agentId/correct` | `{ key, path, line, etag, text }` | `{ etag }` |
| `POST /memory/:agentId/forget` | `{ key, path, line }` | 204, also when it was gone |
| `POST /files` | the bytes, `application/octet-stream`; `?name=&type=`; 25 MB | `AppUploadSchema`; `id` goes into `files` of a message |
| `GET /device` | | `AppDeviceSchema`: this phone as Score has it |
| `PUT /device/settings` | `PhoneSettingsSchema` | `PhoneSettingsSchema`: the settings as they are now |
| `DELETE /device` | | 204, then every connection closes: the phone unlinks itself |
| `GET /stream` | `since`, `epoch`, `notices=1`, `beat` | see below |

All paths stand under `/app/v1`. There is nothing else at the door.

**Chats.** Only a chat that `GET /chats` lists is there. Any other id is a 404 on every route, and the stream doesn't name it: the chats of boards, and those of
agents who left. `chatId` of a task or of something that waits is null then.

**Lines in a message.** A part `other` is a sentence that Score made. With `add: { agentId, state }` the message named an agent that isn't in the room, so
that agent didn't get it (decision 233): while `state` is `open`, show a button "Add" that calls the route above; `added`: only the sentence.
A reply that goes on below a message that the agent read meanwhile (decision 277) ends with the sentence “Goes on below.”; the rest is a message of its own, further down. An installed app needs nothing for it. Its one notification has the words of the newest part, or those above when nothing was written after the last message.
A message that an agent wrote to the person in Telegram ends with a line that says whether it was sent.

**When a task starts** (decision 229). `when` is `{ kind: "now" }`, `{ kind: "myself" }` or `{ kind: "wait", at?, timezone?, after?, rule? }`, `TaskWhenSchema`, with the checks of
Score's own page. Say either `when` or `start`, never both. A task that hasn't begun has `start`, `TaskStartSchema`: `at` is a moment in UTC, so show it in the
phone's own time; `wanted: false`: the person starts it; `after`: the tasks it waits for; `late`: it was due then, and the person is asked. `note` is "Paused" for one that was put aside: it doesn't start at its time.

**What a task needs** (decision 230). `need` says why a task waits for the person: `words` in short, `why` as a sentence, `choices` (answers its agent offers) and
`buttons`, each with the web's own label; null: nothing. Go by `words` and `label`: an unknown `kind` or `action` belongs to a newer Score. `column` is the place on the web's board.
`said` is the line on its card; in `GET /tasks/:taskId` of a done task it is what its agent wrote about the work. `gaveOut`: the work it gave out and waits for; say what holds
each in the phone's own time ("Waits for T-7, which needs you."). `gift`: tasks with the same one were given out in one turn. An item `other` of `GET /waiting` about a task has its
`taskId` and, in `task`, the same `title`, `said` and `need`. `canChange`: "Ask for a change" is offered.

The `result` of a task ends with "N files are only in Score." when its work made files that this message doesn't show.

**What can be done with a task.** `moves` of `GET /tasks/:taskId` is the whole list, the first one first, each with the web's own label; anything else is refused. `asks` says what comes first:
`words` (send them as `text`), `agent` (`give` is an edit with `agentId` and `when: { kind: "now" }`), `sure` (a question), `finger` (see "Starting work"; any other way is 403 `not_signed`), or null.
`edits` says what can be changed: `who`, `when`, `check`. `onlyInScore`: a sentence why the rest is done on the web: a task that Hermes keeps, and one that nobody has started yet and of which not all is the person's own: an agent made it, or words from outside are in it or in a task before it. However such a one got where it stands (left, done, put back, blocked), nothing here starts it but the signed Start while it asks for one; `canChange` is false.
`seen` is the `changedAt` on the screen: of a task that moved on since nothing is changed (409 `changed`). Two actions are possible at any time and look at no `seen`: `comment`, and `opened`, which says that the result was seen.
A `stop` is for the try that ran at `seen`, for no later one; when its engine didn't take it, it is an error, and the same press sent again reaches the engine again. `tookSec` and `cost` are of the last try: `cost.usd` null means that nobody knows, `atLeast` that some of it is missing.

**What else waits.** `GET /waiting` has all that the bell of Score's pages counts, and `waiting` of `GET /home` is their number; 1,000 at most. An item `other` without `taskId` is answered on the web:
`text` says what it is, and `where`, when it is there, what to do and in which place of Score. Without `where` it is in the bell of Score's pages.

**Commands.** A message that begins with a command (`/routine …`) is 403 `only_in_score`, with a sentence that says where to do it; show it and keep the text. Only
`/model <name> <text>` works. A path such as `/home/me/a.txt` is no command.

**Sending once.** The phone makes a `key` for each thing it sends (16 to 64 letters, digits, `-` or `_`; a UUID is fine), keeps it with the text, and sends
the same again until it has an answer. `again: true` means that it had arrived before. A key with another body is 409 `key_used`. The id of a message comes from the phone's id and the key (`idFor` in `sends.ts`), so a phone can look for its own message in the chat after an error. This stays as it is, for installed apps reckon with it. Score
remembers a key for 180 days. `POST /tasks/:taskId/change` has no key: `seen` does the same.

**Never late.** A new task with `notAfter` isn't made after that moment, and one whose time `at` has passed isn't either: 409 `too_late`. A task that had arrived before is found by its key all the same, so the phone may
always send the same again and never has to judge by itself; such a late one is only found, never started (`notStarted` when it waits). `notAfter` is measured by Score's clock, which each answer says in its `Date`: a phone
whose own clock is behind counts from there after the person's next yes.

**Something of another app** (`phone-shared.ts`). `shared` keeps apart what the person passed on from what they wrote themselves: other people's words must not look like theirs.
With a message, `shared: { text }` is the other app's words, up to 16 KB, and `""` when only its files come from there; `text` is what the person added, and never empty (400): the app says "Look at this." when they wrote nothing. The agents get the words and files marked as those of somebody else; no name in them calls an agent, and no command
in them is one. With a new task, `shared` is a text. The task needs its `agentId` and `when: { kind: "myself" }`, or it is a 400: it begins only with the signed Start (see "Starting work") under all of its words, or on the web below its whole text.

A Score from before this refuses `shared` with a 400, and its `hello` has no field `newest`. **So bring Score up to date before the app.**

**A newer app.** `newest` is `AppNewestSchema` `{ build, version, size, sha256 }`, or null. It is the file with the highest build among `score-<version>-<build>.apk` in the folder `android-app` of Score's own folder, up to 25 MB; a person puts it there. An app that Score fetched from GitHub and checked (decision 282) counts too, for a phone whose `x-score-app-key` is the key that signed it; of two with the same build this phone gets the checked one. `/update` needs the same header, or that app is a 404. Score
says its size and SHA-256 and vouches for nothing else. The app compares both, and that the package, the build number and the **signer** are its own, before a person gets to open the file.

## Approving

An approval is a card, `AppApprovalSchema`. The phone shows **all** of it: agent, title, the whole command, every line. When `onlyInScore` is a
sentence, show that instead of Approve. "Refuse" is always possible and needs no fingerprint: `{ "choice": "refuse" }`.

A command can be approved when it is shown whole and as it is, also one that Score can't judge (decision 274). Then `lines` say why care is needed, before all else whether it leaves
the closed box: show them where they are read before Approve.

To approve:

1. Make the digest from what stands on the screen, and compare it with `digest`: hex of SHA-256 over canonical(`score approval card v1`, id, agentId,
   agentName, title, command, at, until or "", chatId or "", each of `lines`).
2. Sign canonical(`score approve v1`, the phone's id, the approval's id, digest) with the approval key. This key is made with
   `setUserAuthenticationRequired(true)` for each single use, so each signature needs the finger, the face or, from Android 11 on, the phone's PIN.
3. `POST { "choice": "approve", "digest", "signature" }`.

### Cards with calls

A card with `list`, `AppCallsSchema`, is about calls of a connector's tool (decision 228); its `command` is empty. Show **every** call: each of its `names` (`what`, `who`, `when`) in a
place of its own, for they are words of others; its `args`; `shown`, the call itself, at least behind a press; and `said`, which is the question of the connector's server, letter for letter, with
the server's name beside it. The person ticks calls that are `open`. `asks: "server"`: the server itself asks, and a yes sends it `yes.sends` as the answer
`yes.answer` to `yes.question`: show these too. The digest is made from more, and the yes names the ticks:

1. The digest: hex of SHA-256 over canonical(`score approval list v1`, id, agentId, agentName, title, command, at, until or "", chatId or "", the number of `lines`, each of them,
   `asks`, `server`, `tool`, the number of `calls`, each call, then "0" when `yes` is null, or "1", `question`, `answer`, `sends`). A call is: `n`, "1" when `open` or "0",
   `shown`, `said`, the number of `names`, for each `what`, `who`, `when`, the number of `args`, for each `name`, `value`. Numbers are decimal text. `said`, `who` and
   `when` are "0" for null, or "1" with the text right behind it.
2. Sign canonical(`score approve calls v1`, the phone's id, the approval's id, digest, each ticked `n`), the ticks from the smallest up.
3. `POST { "choice": "approve", "digest", "signature", "ticked": [1, 2, 4] }`.

A call that isn't ticked is left out for good. Without `ticked`, or with ticks on a card without `list`, the answer is 400 `bad_request`; other ticks or another card need another
signature. A server's question that Score could keep an answer to, or that asks for more than a yes for this once, has `onlyInScore`: "Answer it in Score on the web." "Refuse" works there too.
`listCard`, `listDigest`, `ticked` and `callsBytes` in `proofs.json` are an example.

### For the rest of the job

A card with `forJob` can also be allowed for the rest of the job (decision 281), as "Always for this job" does in Score. `forJob` is what that covers, in Score's words, at most 500 signs:
show all of it above a button of its own. No `forJob`: Score doesn't offer it for this card, or can't show its words whole. A card with `list` never has it, nor one with `onlyInScore`. An older app ignores the field: it isn't part of `digest`.

1. Let the person read `forJob` too, and compare the digest as above.
2. Sign canonical(`score approve for job v1`, the phone's id, the approval's id, digest, `forJob`). The purpose is another, so this signature never counts as a yes for once, nor that one as this.
3. `POST { "choice": "approve_job", "digest", "covers", "signature" }`, with the signed words as `covers`. When Score's words are others at that moment, or it no longer offers this, the answer is 409 `changed` and nothing is allowed.

`covers` and `jobBytes` in `proofs.json` are an example, for `card`.

409 `changed`: the card is another one now; show it again and ask again. Never sign by yourself. "Always" is only on the web.

## Starting work

Work that asks for the person's Start (`need.kind` is `start`, or `late` for a time that was missed) has `starting` in `GET /tasks/:taskId`, `AppStartCardSchema`: every word its agent will
get. Show **all** of it: the title, for whom it is and in which room, `why`, the folders, when it starts and after which tasks, and each of `parts`: `from` above it (whose words they are), then `lead` and `text`.
`outside: true`: say "May hold words from outside". `quoted`: the agent gets each line behind "> ". Parts of `kind` `score` are Score's own instructions and may be folded. When `onlyInScore` is a sentence, show that instead of Start.

1. Make each digest from what stands on the screen, and compare it with `digest`: hex of SHA-256 over canonical(`score start card v1`, id, key, title, agentId, agentName, chatName, changedAt, kind, why, at, late, rule,
   the number of `after`, each of them, the number of `folders`, each of them, the number of `parts`, for each `kind`, `from`, `lead`, `text`, "1" when `quoted` or "0", "1" when `outside` or "0").
   `chatName`, `at`, `late` and `from` are "0" for null, or "1" with the text right behind it. Numbers are decimal text.
2. Sign canonical(`score start tasks v1`, the phone's id, "1" when `now` or "0", the number of tasks, for each its id and digest) with the approval key. Only what is ticked goes in, up to 30. `now`: without the time or the tasks it waits for.
3. `POST /tasks/start` with the same tasks in the same order.

Score makes each card again in the transaction that starts it. `changed`: some word of it is another one now; read it again and ask again, never sign by yourself. `moved_on`: it doesn't wait for a Start any more, also
because this very request came before. One that isn't started holds up no other. A wrong signature is 403 `not_signed` and starts nothing. `start.json` is an example.

## Reports

The figures are those of the web's page, made by the same functions, for the days of `tz`: today, the last 7 days, or the last 28, today among them. `billed` is what was billed to the person's API keys. `coding` is what the
coding agents' tokens would cost at API prices; the person pays their plan, not this amount. **Never add the two.** `usd: null` means that nobody knows: say so, never "$0". `unknownRuns` and `openRuns` are the runs that an amount leaves out; when `counted` is
false, say only that something isn't known. `tokens.some`: "at least". `bars` can be empty. `wrong` lists what went wrong and wasn't put right since; one whose `taskId` and `chatId` are null leads nowhere on this phone. `more`: that many more are on the web.

## Agents: pause, resume, model

A paused agent's running tasks finish their current step, and it starts nothing new; its tasks on the board that haven't begun are held. `everyonePausedAt` counts for all agents, those made later too, and apps ask no model then. Resume all ends only that: an agent paused by itself stays paused.
`left` names agents with tasks that couldn't be held, or let go: say it. The same Pause again, with `seen` as it is now, tries again to hold them; those that a Resume didn't let go are let go by one more Pause and Resume.
The list of models comes in about 4 seconds, whatever a connection does: `unread` names those that didn't answer.

Every request says what the phone showed. `seen` is the `pausedAt` (for all: `everyonePausedAt`) on the screen, null when it wasn't paused; for the model it is `changedAt`, and `from` is `now`, both of the list of models. If it moved on, the answer is 409 `changed` and nothing
was done: read again and let the person press again. Pausing needs no finger. Resuming can undo a stop that the person made for safety, and another model can cost more, so both are signed with the approval key, over canonical of:

| | Purpose | Fields |
|---|---|---|
| Resume all | `score resume all v1` | phone's id, seen |
| Resume | `score resume agent v1` | phone's id, agentId, seen |
| Model | `score change model v1` | phone's id, agentId, seen, from.providerId, from.model, to.providerId, to.model |

A wrong signature, or a phone without that key, is 403 `not_signed`. A model that isn't in the list is refused with 422, also when its connection has no key (`provider_missing`). `agents.json` is an example. Nothing else of an agent can be changed or read here:
no key, address, permission, connector, instruction or price. Each of these acts stands in Settings › Devices, "What phones changed", with the phone's name.

A Score from before this has none of these routes: 404 `not_found`, "Couldn’t find that." Say that Score is older than the app.

## Screens

`state` of a screen: `live`: an agent works on it, and only then there are pictures. `person`: somebody has control of it on the web. `starting`. `off`. `web`: the shared browser is watched on the web; its steps are here and no picture. `why` is the sentence to show for one that isn't live.
A person's own hands are never shown: while somebody has control there is no picture, no step and no `run`, whoever asks; Score asks who has control last, right before each answer leaves. `run` null under `person` doesn't say that the work is over. While somebody has control of the shared browser, whoever works in it is `person` too. In the list a screen of which Score can't say that is `off`, with `why`. **A phone only looks.**
A step says what was done in the browser, without an address's query, name or password. Of a command, a script or a file it says only the kind: "Ran a command", "Edited a file". No route takes a screen over, types, presses, turns it on or off.

Ask for one picture at a time, over a connection of its own, and only while somebody looks. The number of a picture is never used again for another one, also after a restart. `small` is half as wide and half as high. A phone with two questions for pictures open, or that asks for a fourth within a second, gets 429 `busy`, and the rest of the API isn't slowed by it.
A picture over 4 MB is 413. An unknown `state` belongs to a newer Score: show no picture.

**Stop** ends the one work `run` names, like the Stop of its chat or of its task on the web, and needs no finger. What its agent does next is `stop.next`, null when nothing waits. `stop: null`: this one is stopped on the web. The same `key` is one press and one line in Devices, however often it is sent; while the work goes on after `stopping` it asks the engine once more to end that one run and does nothing else: what was written since is answered. So offer that after a while. 409 `over`: that work had finished, and nothing was done, whatever runs now;
409 `changed`: it can't be stopped from a phone. Each Stop stands in Settings › Devices with the phone's name.

`screen` of `GET /home`: `{ agentId, what, more }`, the newest of the live ones, what it does, and how many more there are; null when there is none. A message that is being written, and a task that is being done, have `screen`, the agent whose screen it uses. A Score from before this has no such field, and answers 404 `not_found` on the routes.

## Knowledge

**The text.** `text` is the note without its properties (the part between `---` at the top), with its own line ends. A picture that stands in the note is one sign, U+FFFC, listed in `pictures` by its place `at`. All places count UTF-16 units of this
text, as Kotlin and JavaScript do. `GET /notes/picture` gives the bytes. `odd-notes.json` has 27 notes with what is shown of each: test yours with it.

**Saving.** Send only what changed, against the text of `etag`: `changes` in the order of the text, none over another, up to 500, each `insert` up to 64,000 signs. Score puts them into the file and leaves every other byte, the properties and the pictures
as they are. A picture goes away only when its sign lies between `from` and `to`. The answer has the etag for the next save. 409 `changed` has `etag`, the one of now: read the note again, put the person's words into it, and save against that; nothing was
written. When the person chooses “Use mine”, the other text stays under Older versions: a save joins only this phone's own version of the last 60 seconds. A save has no key: sent again after a lost answer it is 409 `changed`, and the note already has the words. One save a second for a phone; two more wait their turn, then 429 `busy`.

**A picture.** Bring it with `POST /files`, then save a change with `picture`: the `id`. It goes in the place of the one U+FFFC in `insert`, or behind `insert` when there is none. PNG, JPEG, GIF or WebP (415), at most 1.5 MB (413). It then stands in the note itself, as
the web's editor writes it. **Paint it anew first**, at most 1,600 dots on its longer side: Score keeps the bytes as they are, with the place where they were taken.

**What isn't written here.** `readOnly`: `long` (over 256,000 signs; `text` is its beginning), `coding` (not clean UTF-8), `memory`; a write is 409 `read_only`. A change that would make something into properties or into a picture by its letters alone is 422 `not_possible`, with a sentence. Nothing here
opens a note to agents: `hidden` and `mainAgentReads` only say it. The right goes along when a note is moved. A text that comes back, or an older version, is at least as hidden as it was; when Score can't know that, it is hidden, and so is a new note at the
place of a hidden one. **`nowHidden: true`** in the answer of `bring-back`, `restore`, `move` and `POST /notes`: agents could read this text before and can't now. Say it: "Agents can't read this note now. You can open it to them on the web." It is false when the note was hidden
already, and the same for the same key again. Versions from before the update that brought notes to the phone are such a case: Score didn't write down who could read them, and a phone opens nothing.

**A new note** takes its name from `title` without signs that a file name can't have; when that is taken " 2" is added. `Memory` is for agents only. **`from`** is the path of the note the text came from: always send it when the text was read from a note (“Keep both”, or a copy). The new note is hidden when that one is hidden or was hidden once; also when it is gone,
unless Score deleted it and knows that agents could read it. Without `from` such a text would be open to agents. Leave it out for words the person typed.

**The same key.** Send `POST /notes`, `move`, `delete` and `bring-back` again with the same key and the same body after a lost answer, also when Score stopped in between: it is done once and the answer is the same. After a 503 nothing was done, and the same key does it then. `restore`, `tag` and `correct` may answer 409 `changed` then: read again.

**Odd notes.** One whose path is longer than the contract allows is left out of a list, and `more` is true; a link to it has `path: null`. A note that isn't clean UTF-8 keeps its links as they are when another note is moved, and comes back byte for byte.

**Deleting** goes only when the history has this very text, else 409 `no_version`. "Undo" is `bring-back` with the `commit` of the answer; 409 `exists` when another note has the name now.

**What an agent remembers.** `line` names one fact by its words, so it holds while others change. `kept: "outside"`: Hermes keeps it, and it is only read here (409 `only_in_score`). `state: "away"`: it can't be read right now; never say that the agent remembers nothing. `forget` takes the
words out of the note, its older versions and the search, for good; `git` says whether the history of the folder may still have them: say so before the person answers. 204 only when they are really gone, else 409 `not_forgotten`. Summaries of chats are only read here (409 `read_only`).

Each change stands in Settings › Devices with the note's path, saves of one note within ten minutes as one line; of a memory only whose it was. When Knowledge is off every route is 503 `knowledge_off`. A Score from before this answers 404 `not_found`.

## What a reply draws

Decision 284. Shapes: `packages/contract/src/phone-drawn.ts`; worked examples of every rule: `apps/server/test/fixtures/phone/drawn.json`.

**What it names**, as `![words](chart.svg)`: a part `text` has `drawn?: [{ n, from, to, words, kind, why? }]`. `n` counts from 0 over all parts. `from` and `to` are its
place in this very text, in UTF-16 units; take these signs out and put the picture there. `kind` is `picture`, `drawing` (SVG) or `page` (HTML), by the name alone, so that
the right space can be kept. `why`: Score won't show this one; don't ask, show the words and the sentence. At most 50 in a message. The field is missing while the reply is written, in the person's own
messages, where `fromOthers` is true, and from an older Score.

The route answers with the bytes. `x-score-kind` says what they are by their content; `x-score-title` is the title, percent-encoded. A picture has up to 10 MB and 40
million dots, a drawing and a page up to 1 MB of clean UTF-8. **Both are given as they were written: treat them as hostile.** Refusals: `404 not_found`, `409 conflict` (being
written), `409 changed` (tasks), `409 only_in_score`, `413 payload_too_large`, `415 unsupported`, and `429 busy` when four are on their way. `message` can be shown as it is.

**What it holds in a fenced block** the app draws from the text it has, when the reply is done and only in an agent's own words. Leave out a byte order mark, white space,
comments and `<?xml … ?>` at the beginning. The language is the first word behind the fence.

| Language | And it | Kind |
|---|---|---|
| `html`, `htm`, `xml`, `svg` or none | begins with `<!doctype html` or `<html` | `page` |
| the same | begins with `<svg`, perhaps behind a `<!doctype svg …>`, and ends with `</svg>` | `drawing` |
| `mermaid`, `mmd` | isn't empty | `diagram` |

Over 1 MB (20,000 signs for a diagram) it stays code, and so does a heavy drawing (below). A page whose scripts are in other files shows its code first, with one line why; a missing
font, style or picture doesn't count (`packages/contract/src/page-files.ts`, and `needsFiles` in `drawn.json`). Its title is that of the page, else its first heading; the `<title>` of a drawing before its first shape; `title:`, `accTitle:` or a line `title …` of a diagram.
Else "Page", "Drawing", "Diagram". Before it stands whose it is: "Page by <agent>", "Drawing by …", "Diagram by …", or "From a reply".

**A heavy drawing** (`packages/contract/src/svg-weight.ts`; examples for both sides: `apps/server/test/fixtures/phone/heavy-svg.json`). The text is read tag by tag as a browser
reads XML: quotes respected, the first attribute of a name counts, prefixes are dropped. It is heavy when one of these is true:

- It has `<!ENTITY`, `<!ATTLIST`, `<?xml-stylesheet`, or an `@import` in a style of anything but an `http://` or `https://` address.
- Something names an `id` that stands there twice. Twice and never named is nothing.
- An `id` holds `&`, `%` or a backslash **and** the drawing names anything at all (an `href`, `url(#…)`, in a style too) or has a `<set>` or `<animate…>`.
- An `href` on anything but `<a>`, or what stands in `url(…)`, holds `&`, `%` or a backslash; or the word `url` is only found once character references and CSS escapes are undone.
  In a style, comments and CDATA marks are taken out first. An address that begins with `http://` or `https://` names nothing and is never heavy, whatever it holds: **so it must load nothing where the drawing is shown.**
- It has a `data:` address of any type but png, jpeg, gif, webp, avif or a font.
- It comes to more than 200,000 elements. A `<use>` counts what it names; `url(#x)` on an element counts `x` once for each element in it, and a `<marker>` also for each letter and number of
  `d` and `points` in it. Names from a style sheet, a custom property or `<set>`/`<animate>` count at every element but gradients. Elements are inside or named by each other at most 500 deep.

What gets past this must be caught where it is drawn.

## The stream

`GET /stream` is `text/event-stream`. The first event is `hello` `{ epoch, seq }`. Then:

| Event | Data | |
|---|---|---|
| `changed` | `{ what, id }` | read it again: `chat`, `chats`, `waiting`, `task`, `agent`, `home`, `screen` (the screen of the agent `id` went on or off; not each step), `note` (the note at the path `id` changed, came or went; a moved one is told by both paths) |
| `text` | `{ chatId, messageId, append }` | a piece of a reply that is being written |
| `notice` | `AppNoticeSchema` | a notification, by the settings of this phone. The same thing has the same `id`: show it once |
| `standing` | `AppStandingSchema` | only with `beat`: every notice of the kind `waits` that is still so |
| `reset` | `{ seq }` | too much has happened: read everything again |

- `id:` is the number to go on from. Keep the last one, together with `epoch`, and come back with `?since=<id>&epoch=<epoch>`. An `id:` may stand without
  data; it counts all the same. An event without `id:` belongs to the one after it.
- Nothing is missing and nothing comes twice when the phone does that, however it was cut off.
- `notices=1` sends notices only, for a phone in the pocket. What was answered meanwhile isn't told any more.
- A sign of life comes every 25 seconds. After 60 seconds of silence, connect again.
- `beat=<25 to 600>`, only with `notices=1`: a sign of life only every so many seconds, so that the phone can sleep. Then `standing` `{ items: [{ id, about }], quiet }` comes once the
  phone has everything up to its `id:`, and again when the list changes, on an event or with the next sign of life. A notification of the kind `waits` that isn't in it is over, wherever it was answered: take it down. After a `reset`, or
  a new `epoch`, it is also the only way to know what was missed: show what the phone doesn't know by the title "Something waits in Score".
- `about.what` is `approval`, `question`, `task`, `chat`, or `other` for what is answered on the web: a pause, code, a workflow, a result to be sent back, a sign-in that ended, a program that waits for a yes, or the stop after a crash.
- `answers` of a notice: a question's options, when there are at most three short ones, one is chosen, no details are hidden and nothing was cut. Any of them may be sent to `POST /waiting/questions/:questionId` as it is.
- `kind` of a notice: `waits`, `done`, `message`, or `told`: an agent wrote to the person because they asked for it (decision 231). `told` comes whatever `messages` says.
- `cut: true`: `text` isn't all of it. Offer no answer and no refusal then, only the way into the app: what matters may stand at its end.
- `quiet: true`: show it without a sound. `text: null`: the person hides details; show the title alone. The title of a message never names the room ("Builder wrote something"); its name goes with the words ("Start page: All done").

## Versions

`/v1` stays as long as an app uses it. Something that can't be added without breaking an app becomes `/v2` beside it. Raising `OLDEST_APP` locks older apps
out with a plain sentence, so it is for security only.
