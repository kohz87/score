# The Android app

`apps/android`, a Gradle build of its own. How to build it: `apps/android/README.md`. What it may ask Score: `docs/APP-API.md`. Threats: `docs/threats/android-app.md`. Decision 234.
Parts A1 (link, unlock, four places, settings of this phone, unlink) and A2 (Home, chats and rooms: reading, writing, files, speaking).

## Two modules

- `core` is plain Kotlin and knows no Android: the QR code, the proofs, linking, pinned TLS, the choice of address, the shapes of the API, the stored record, the lock's
  clock, and since A2 the messages: what waits (`talk/Outbox.kt`), what is known of a chat (`talk/Talk.kt`), the stream, Markdown. So all of it runs in tests, and against Score's real door.
- `app` is what needs a phone: the Keystore, the camera, the system's question for a finger, the screens. `model/AppModel.kt` is the only place that decides which screen is shown.

`core` gets the phone's keys as `PhoneIdentity` and `ApprovalKey`, and its safe as `Sealer`. In the app they are handles of the Keystore, in tests keys in software.

## The way to Score

One class builds connections, `PinnedTls`: TLS 1.3, one trusted key, no authority, no redirects, no cookies, no proxy, no cache. `Door` chooses the address:

| | connect | an answer |
|---|---|---|
| at home, each address | 1.5 s, all together 3 s | 8 s |
| outside | 8 s | 15 s |

The home address that worked last comes first. When a connection ends, or the app comes back to the screen, it begins at home again. When nobody answers: 1, 2, 4 … 60 seconds.

There are three doors, so that none waits for another: one asks, one hears the stream, one carries files.

A request that got no answer is asked again over a new connection and at the next address, so it may reach Score twice. Settings, unlink, read marks and Stop may. A message carries the API's own key against doing it twice; a question
takes one answer, and Score refuses a second. **A3 and A4 must send that key too.**

**Off the screen nothing runs,** with one exception: what was pressed just before has ten seconds to arrive, a file the person is saving may finish, and linking that is cut off tells Score so.

## Keeping up while somebody looks (`model/Live.kt`)

The stream says *that* something changed; the app reads it again only if it is on the screen, and messages at most once a second, Home every two, lists every three, agents every five. The words of an answer come in the stream itself. A stream that
breaks goes on where it stopped (`since`, with the history's `epoch`); if Score doesn't have the gap any more, all is read anew. Without a stream, for example behind a proxy, all is read every 30 seconds, and the stream is tried again now and then.

**What an hour of looking costs,** measured at the real door with its small made-up team: nothing happens: 5 KB (a sign of life of 36 bytes every 25 seconds), about 17 KB with the network's own headers. Reading every 30 seconds as before: 1 MB. Opening the app:
10 KB. An answer in 20 pieces: 6 KB. Pictures come on top: at home by themselves, away from home only when pressed.

## A message on its way (`talk/Outbox.kt`, `talk/Sending.kt`)

1. Send stores it, sealed, with a new key; then the box is empty. If it can't be stored, the words stay in the box.
2. Its files go first. Score's id of each is stored before the message goes, so that the same key always means the same message.
3. Before the message goes it is marked "may have arrived". From then on it can't be taken back; Score is asked with the same key until it answers. If not a byte left the phone, the mark goes again.
4. Score's yes takes it off the phone. A no stays visible with Score's sentence: "Try again" or "Take back". What was written after it in the same chat waits.

**Chats don't wait for each other.** Files and messages go two ways side by side, and of each chat only the first goes. A message with trouble of its own (a damaged file, one that was too slow twice, an error of Score at it) says why and offers "Try again" and
"Take back"; only its own chat waits. After an error of Score the chat is looked at before the message is taken back, for it may have been made.

**What the phone can't read now** (`CantRead`), be it the link or the outbox, is not the same as nothing there. Then nothing is deleted, written over or taken in, no new key is made, the app says so and tries again. Only the person can give it up, with "Link again"
or Unlink, and both say first what would be lost.

**Drafts,** files in a box and begun answers to questions lie in the same sealed list. They are stored when the app leaves the screen, so only a crash or an empty battery while somebody types loses what is typed. A message that waited 150 days isn't sent by itself any more: Score forgets keys after 180.

## Files, pictures, speaking

Android's own pickers hand over what the person picks, so the app has no right to storage. A picture is painted anew at up to 3,000 dots a side and 8 MB: place, time, camera and name stay behind; a moving GIF stands still. **Other files go as they are, with all
that a PDF or Word file says about its writer.** A picture taken in the app goes from the camera's memory into the sealed store and never to the gallery. Files that wait lie each under a key of its own; those keys are in the sealed list.

"Speak now. Uses your phone's own speech recognition." The microphone is there only when Android says that it can recognise speech on the phone (`isOnDeviceRecognitionAvailable`, from Android 12), and only that recogniser is used. Android 10 and 11 can merely be asked to stay offline, and some phones don't,
so there it is left out. Android doesn't promise that the maker's recogniser sends nothing; the app doesn't either. Android 17 means to retire this way, and its replacement only *prefers* the phone: don't follow it unseen.
Where the language is missing, Android 13 and later can load it, after a press.

**Which Android it is made for.** Built with the tools of Android 17 (`compileSdk` 37), made for 16 (`targetSdk` 36): so Android 17 doesn't ask for "Nearby devices" before the app may reach the home network. **Move to 37** when the
app is to go to Google Play and Play asks for it, or when an Android refuses apps made for 36. What comes back then: the right `ACCESS_LOCAL_NETWORK` in the manifest, the question for it together with the camera, a sentence and the
way to the phone's settings when it is missing, its line in the threat note and in HANDS-ON, and `OldTargetApi` in `app/build.gradle.kts`.

## Linking that ends

Cancel, leaving the app, and a phone that goes away end linking on both sides. The phone tells Score (`DELETE /app/v1/link`) for at most four seconds, then deletes its keys. If the person's yes was faster, the phone takes itself off
Score's list. Score's page says "The phone stopped", also when it hears nothing: after three seconds without a connection or ten of silence. A yes to a phone that isn't connected is refused.

**The short codes.** Under each sentence about a failure stands `Details: N4-HK-A36-1`: why, the kinds of error on the way, Android's number, the app's number. Never an address, a name, a key or a secret.

| | |
|---|---|
| N1 | the phone has no network |
| N2 | no address answers |
| N3 | somebody else answered, or didn't know the secret |
| N4 | reached, but the secure connection failed |
| N5 | the phone's key can't sign |
| L1 | the code is too old, or another phone used it |
| L2 | Score said no |
| L3 | Score stopped answering while the number was shown |
| L4 | the question for the finger was closed |
| L5 | the finger is locked after too many tries |
| L6 | the approval key can't be used |
| L7 | no keys could be made |
| L8 | the link couldn't be stored |

The kinds of error, outermost first: C connect, R no route, U unknown name, T too slow, I interrupted, X connection broken, E ended early, H handshake, P protocol, S other TLS, Z certificate, N made and can't sign, K key refused, G signature, W key store,
V the phone's crypto, O other. After L4 to L6 it can be the number of Android's question instead (7 and 9: locked).

## What an answer has to pass

At most 4 MB, JSON, decoded into the shapes of `core/api/Shapes.kt`. Unknown fields are ignored; an unknown kind of message or question becomes "Open Score for this". What doesn't fit is an error with a sentence, never a crash and never half a screen.
A colour, a shape or a time that isn't one falls back to a plain one.

**A message is cut to a budget** while it is read (`Budget` in `words/Markdown.kt`): 300 blocks, 300 cells, 20,000 signs, 1,200 lines, 1,000 marks (a link counts eight), lists six deep, quotes three. The rest is "This goes on. Open Score to read the rest." `words/Rows.kt`
makes rows of the blocks, and the list draws those that are seen. The worst message found takes 87 ms and 13 MB on the builder's computer (`LongChatTest`, `-Pmeasured=<file>` writes the numbers); before the budget 8.7 s and 857 MB.

**The place of the reader** (`ui/Keeping.kt`): at the end the list follows; anywhere else the line that is read stays where it is while an answer grows. **Pictures** on the screen are held; the rest gives way above 64 MB, and none is asked for again while it is seen.

## Seams for the next parts

- **A3 The bell:** questions are answered (`ui/Asking.kt`); approvals only show, and say "Answer it in Score on the web". Their answers go through `ApprovalKey.sign`, which exists and asks for the finger; the digest of the card is still to be written, with the vectors of
  `apps/server/test/fixtures/phone/proofs.json`: one for a plain card, one for a card with calls and its ticks (`ui/NeedsSheet.kt` draws these already). `kind: "told"` is a notice that an agent wrote to the person.
- **A4 Tasks:** replace `TasksPlace`. When a task starts is read and said (`core/api/Start.kt`); a new task sends `when`.
  What a task needs, its ways on, what it gave out and what a finished one brought are shown in the web's words (decision 230); their buttons are still pressed on the web. Start has its route,
  `POST /tasks/start`, signed like an approval, with a worked example in `apps/server/test/fixtures/phone/start.json`; the app doesn't read `starting` yet.

## Different from the mock-up, on purpose

No "Type the address instead" (Score can't link without the code), no "New task" yet, no calendar or mail in the day's card (the API has none). "Unlink this phone" for "Remove this phone".
One more line, "Lock this app": the mock-up says the time can be changed. Agents have Score's own shapes. The steps line says "5 steps" without a time, for the API has none; opened it names the tools, not what they did. The arrow to send is grey while there is nothing to send. A result opens as a sheet with its words and files, without
the mock-up's figures. Code is in the phone's own font.

## Tests, and what they can't show

`:core:test` and `:app:testDebugUnitTest` run on the JVM; `:core:contractTest` starts Score's real door (`apps/android/door/open-door.session.mjs`) under the server's own test guards. The screens are drawn by Robolectric with Android's own graphics, in both looks and two sizes of
letters. `BreakingTest` sends 60 messages through a wire that breaks at any byte while the app "ends" now and then, and finds each once, in order, with its files. `SendingTest` does the same with a store that fails at any reading or writing. **Only a real phone shows:** the Keystore and its secure chip (above all whether Android's TLS signs with such a key), the finger, the camera, the picture in the recent apps, windows laid over the app, the pickers, the recogniser, the keyboard, the release build at work, and the battery.
`apps/android/HANDS-ON.md` goes through them.
