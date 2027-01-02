# The Android app

`apps/android`, a Gradle build of its own. How to build it: `apps/android/README.md`. What it may ask Score: `docs/APP-API.md`. Threats: `docs/threats/android-app.md`. Decision 234.
Parts A1 (link, unlock, four places, settings of this phone, unlink), A2 (Home, chats and rooms: reading, writing, files, speaking), A3 (the bell, approvals, notifications), A4 (tasks and results) and A5 (Share to Score, a newer app, licences).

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

There are three doors, so that none waits for another: one asks, one hears the stream, one carries files. A phone in the pocket has one more that only hears, and a button of a notification makes one for itself. Score lets one phone have twelve.

A request that got no answer is asked again over a new connection and at the next address, so it may reach Score twice. Settings, unlink, read marks and Stop may. A message carries the API's own key against doing it twice; a question
takes one answer, and Score refuses a second. An approval has no key: Score takes one answer to it, and a lost one is looked up ("Saying yes"). New tasks and every press on a task carry a key too; the key of a comment lies in the sealed outbox with its words until Score has answered, so that it isn't written twice when the app ends in between.

**Off the screen nothing runs but what the person chose** under "How this phone is told", and until they choose, nothing. Besides: what was pressed just before has ten seconds to arrive, a file the person is saving may finish, and linking that is cut off tells Score so.

## Keeping up while somebody looks (`model/Live.kt`)

The stream says *that* something changed; the app reads it again only if it is on the screen, and messages at most once a second, Home every two, lists every three, agents every five. The words of an answer come in the stream itself. A stream that
breaks goes on where it stopped (`since`, with the history's `epoch`); if Score doesn't have the gap any more, all is read anew. Without a stream, for example behind a proxy, all is read every 30 seconds, and the stream is tried again now and then.

**What an hour of looking costs,** measured at the real door with its small made-up team: nothing happens: 5 KB (a sign of life of 36 bytes every 25 seconds), about 17 KB with the network's own headers. Reading every 30 seconds as before: 1 MB. Opening the app:
10 KB. An answer in 20 pieces: 6 KB. Pictures come on top: at home by themselves, away from home only when pressed.

## The bell and saying yes (`core/answer/`, `model/Deciding.kt`, `ui/ApprovalCard.kt`)

Newest first and by chat, as Score's own bell; while the sheet is open nothing in it changes places. A card shows every word that its digest covers, uncut and unfolded. Each piece (the head with the command, each call, what a server is told) counts as read when its end
was on the screen; `Review` holds that for one digest, so a card that changed is read anew. Only `Review.yes` makes something that can be signed, and only of a card whose own digest, made from what is shown, is Score's, and that holds no disguise (decision 224).
Else the card has only "Refuse" and the reason.

Yes: read `/waiting` anew; if the card is gone or another one, say so and stop. Then Android asks who holds the phone, the key signs, and Score decides. Without a network nothing is signed or kept for later. If the answer gets lost, Score is asked once whether the card still waits. "Always" isn't offered.

**For the rest of the job** (since 0.4.0, decision 281). When Score sends `forJob`, a line stands under the two buttons, then what it covers in Score's words, and "Allow for this job"; the yes above is called "Approve once". The words are a piece of their own (`Review.pieces`), known by the digest and the words together. Only `Review.yesForJob` waits for them: "Approve once" opens when all above it was read, for it signs nothing of what stands below. When only these words change, only they are read anew. Android's question is "Allow for this job?" and repeats them. Another purpose is signed (`Card.kt`). "Read all of it first" keeps its room once it was there, so that no button moves when it can be pressed. An older Score sends no `forJob`, and the card stays as it was.

**The key takes the finger, the face or the PIN** (each use anew) on Android 11 and later. Android 10 can't do that for the PIN, so there it is the finger or face. Phones linked with an app before A3 have a key without the PIN; they keep it until they are linked again.

## Something new while the app is open (`model/Arriving.kt`, `ui/Banner.kt`)

What begins to wait while somebody looks is told by a small card over the bar of the place they are in, also over a sheet: what it is and who asks, in the words of its card, "Look" and an x. Over an open sheet there is no "Look", for the bell would take its place and lose what was chosen there. `Arriving` compares each reading of `/waiting` with the one before; the first after the app was opened tells nothing. So it needs no notification and is there for every way of being told, also "Not". It is silent when "Something needs me" is off.
It goes after eight seconds (longer for those who told Android so), or when the thing is answered anywhere. "Look" goes the way of a notification (`cameFor`), so the bell opens at that card; a task, which has no time and else stands at the end, comes first then. Several are one card with their number, and "Look" leads to the one that came last. Leaving the app forgets it. With hidden details it says "Something waits in Score". No yes is given there, and what lies under it doesn't count as read (`Seen.kt`).
It lies over the place and moves nothing. Each field says where it stands while somebody types (`typedIn`): then the card is one line above the field, and where there is no room it waits until they are done. On a low screen it is always one line.

## Told in good time (`core/told/`, `told/`)

There is no Firebase, so the app hears by a connection of its own. The person chooses on Home or under You › This phone; nothing is chosen for them, for a line that stays among the notifications would surprise. Read on developer.android.com in December 2026:

| | At once | Now and then |
|---|---|---|
| how | a foreground service of the kind `specialUse` holds one connection, with a quiet line | a job every 15 minutes, the shortest that Android allows, looks and hangs up |
| battery | a sign of life every 4 minutes and a check every 15; **not measured**, HANDS-ON asks for it | up to 96 short connections a day |
| data, worked out and not measured | about 360 signs of life a day, under 100 KB with their headers, and what is told | about 96 times opening TLS, some 0.5 MB |
| Android may delay it | while the phone lies still (Doze) unless Score is taken off the battery list; a maker's own battery saver may end it | by hours in Doze; once a day when the app isn't used for days ("restricted") |

Why `specialUse`: `dataSync` ends after six hours a day and may not start after a restart, `shortService` ends after three minutes, `remoteMessaging` is for texts between one's devices. Google Play would review it; the app isn't there.

- **After a restart or an update** a receiver starts it again. What still waits is shown again without a sound.
- **Another network, or the end of Doze:** Android says so, and the connection is made anew at once. A check every 15 minutes (an alarm that Doze allows, though rarer) does it when nothing was heard for eight and a half minutes.
- **Android ended the service:** it starts again by itself where Android allows it; else the job looks, and tries to start it.
- **"Battery optimised":** the sheet says that something may come late and opens the phone's own list. The app doesn't ask for the right to change it.

**Nothing twice, nothing for ever.** `Ledger` keeps, sealed, which ids were told and up to which number of Score's log; never a word. It is written before something is shown, and what is over is taken down before that is written. `standing` says what still waits, so an answer given anywhere takes the notification
away. What waited before the first connection is in the bell and doesn't ring.

**What it says.** Details hidden: "Something waits in Score", no buttons. Else on a locked phone only the title, and unlocked the words, "Refuse" and "Look and approve", or a question's ready answers. Of what was cut, by Score or by the phone, only "Open to read it all". The words are put in when the phone is unlocked. When its screen goes dark everything with words is cancelled, and plain ones come back one by one (`Slowly.kt`): Android drops changes above five a second and would leave the words there. "Now and then" can't hear that, so it never shows them. Nothing goes to a watch.

**How many.** Android takes 50 of one app and says nothing of the rest. Up to 40 stand there one by one; beyond that one line says "60 things wait in Score", and `Ledger` keeps the others as held, not as told. They come up when there is room.

**How it sounds.** One sound for what comes within five seconds, none in quiet hours or while
the person looks at Score. Each kind has a channel, so the phone's settings can silence it too.

## Tasks (`core/task/`, `model/Acting.kt`, `model/NewTasks.kt`, `ui/TasksPlace.kt`, `ui/TaskPage.kt`)

**Score decides what can be done.** The page of a task shows the `moves` and `edits` that Score sends, with Score's words, and nothing else. A press names the state that was on the screen (`seen`); if the task moved on, Score does nothing and the page is read anew.
Each press has a key and keeps it until Score answered, so pressed again after a lost answer it still counts once. These keys are in memory only: if the app ends just then, only a comment could be written twice; every other press is refused for a task that has moved on. **Nothing of it is kept for later:** without a network it isn't done, and the app says so. Words that were typed for it stay in their box, sealed like a draft.

**A Start of work with words from outside** is signed. As with an approval, a piece of the card counts as read when every line of it was on the screen, and nothing counts under an open sheet; before Android asks for the finger the card is read anew, and another one is refused. The buttons say when it would begin.

**A new task is made once** (`Making`). It is stored sealed with its key and waits beside the messages; the board shows it as "Not sent yet". It is asked for again with the same key until Score answers.

**Never late without a new yes.** One that would begin by itself carries the moment until which the yes counts:

| it begins | the yes counts until |
|---|---|
| now, or after others | 12 hours after it was given (decision 229) |
| at a time | that time |
| "I start it myself" | always: nothing begins |

After that the phone asks at the top of the board: "Start now" (for one after others: "Start after them"), "Another time", "Take back". It asks also when there is no network. If the task may have reached Score already, the phone can't know, so it asks Score with the same key: Score finds it, or refuses it as
too late and makes nothing. A phone whose clock is wrong by more than 12 hours is told "too late" for what should begin now; that is the safe side.

**The result** is drawn as messages are, its blocks too ("What a reply draws"). A text or HTML file that lies with the task opens as the letters in it (its first 5,000 lines), pictures in the app, and everything goes to where the person says by Android's own picker. The app hands no file to another app by itself: that would need a provider that others can read.
A result is "New" until its page was open here or on the web.

## A message on its way (`talk/Outbox.kt`, `talk/Sending.kt`)

1. Send stores it, sealed, with a new key; then the box is empty. If it can't be stored, the words stay in the box.
2. Its files go first. Score's id of each is stored before the message goes, so that the same key always means the same message.
3. Before the message goes it is marked "may have arrived". From then on it can't be taken back; Score is asked with the same key until it answers. If not a byte left the phone, the mark goes again.
4. Score's yes takes it off the phone. A no stays visible with Score's sentence: "Try again" or "Take back". What was written after it in the same chat waits.

**Chats don't wait for each other.** Files and messages go two ways side by side, and of each chat only the first goes. A message with trouble of its own (a damaged file, one that was too slow twice, an error of Score at it) says why and offers "Try again" and
"Take back"; only its own chat waits. After an error of Score the chat is looked at before the message is taken back, for it may have been made; it is known by its id, which comes from its key (`messageIdOf`), and not by its words, which may have been said before.

**What the phone can't read now** (`CantRead`), be it the link or the outbox, is not the same as nothing there. Then nothing is deleted, written over or taken in, no new key is made, the app says so and tries again. Only the person can give it up, with "Link again"
or Unlink, and both say first what would be lost.

**Drafts,** files in a box and begun answers to questions lie in the same sealed list. They are stored when the app leaves the screen, so only a crash or an empty battery while somebody types loses what is typed. A message that waited 150 days isn't sent by itself any more: Score forgets keys after 180.

## Share to Score (`share/`, `core/talk/Share.kt`, `model/Sharing.kt`, `ui/ShareSheet.kt`)

Another app may let this one read what it shares only for a moment. So `ShareIn`, a small activity of its own, copies it at once, sealed, as attached files are; then it opens the app, with nothing in the call. Behind the lock the sheet shows what came: words uncut behind "Read all of it", files with name and size.
The person chooses the main agent, an agent, a room or a new task, and may add words. Only their press sends it. "Send" can't be pressed for 0.7 seconds after a new thing came, for another app can put one there under the finger.

- **What is taken:** text and links, pictures (painted anew), PDF, Word (docx), Excel (xlsx) and text files, by their first bytes and their name. Up to ten files, 25 MB each. Words that don't fit beside a message (16 KB) go as a text file. The rest is named in one sentence. An address that is this app's own, or that is no `content:` address, isn't read.
- **An app that doesn't answer** has a minute; then the person reads that it didn't hand the thing over. It keeps the thread that asked it, so all shares together have four of their own (`ShareIn`), and the rest of Score never waits for them. When Android stops the copying in the middle, the app says "Share it again".
- **One thing at a time.** A new one takes the place of one that wasn't sent. It outlives the app's end and goes with Unlink; closing the sheet deletes it.
- **Sending** is that of any message ("A message on its way"): one key, sealed, once. The other app's words travel in a field of their own, `shared`, so that agents get them as words of somebody else. With files Score says the same above them, also when there are no words: long words come as a file too.
- **A new task** takes words only and starts nothing: it waits for the signed Start under all of its words.
- **No chats in Android's own share list,** though Android offers it: their names would stand outside the lock.

## A newer app (`model/Updating.kt`, `keys/OwnApp.kt`, `files/Licences.kt`, `ui/AboutApp.kt`)

Score fetches it from the releases of its own repository (below), or the owner puts `score-<version>-<build>.apk` into `android-app` in Score's folder. `hello` names the newest with its size and SHA-256; the app shows one line under You › This phone, and one behind the bell until it was seen. It isn't counted there, for it waits for nobody. Nobody but the owner's Score is asked.

At a press the app gets the file over its pinned connection, compares size and SHA-256, and then package, build number and signer with its own. **The signer:** Android is asked in the old way and in the new one, for Android 10 and 13 look at the signature only then. All that sign the file now must be those that sign the running app. A file with a wrong number in its name is refused with its right name. What came belongs to the one app that Score named; when Score has another, it is begun anew. Only a file that passes can be saved, where the person says by Android's picker. They open it in the phone's Files app, where Android asks, and checks the signer once more.

**Why saved and not opened.** To open the installer itself the app would need `REQUEST_INSTALL_PACKAGES` and a provider that hands files to others. That right would let whoever takes over the app ask for any other app to be installed. Saving costs the person two presses, once in a while, and the app keeps neither. The browser can't fetch it: the door speaks only to a linked key.
**What is left:** between saving and opening, an app with the right to all files could change the file. For an update Android then refuses it, for the signer is another.

**From GitHub to Score** (decision 282, `apps/server/src/domain/app-updates/`). Once a day, and some minutes after each start, Score reads the list of releases and takes the highest build among those tagged `app-v<version>-<build>` with the file `score-<version>-<build>.apk`. Only `api.github.com` and the host of release files are asked, over HTTPS, without a token and with the word "Score" for a name. Score checks the signature itself
(scheme 2 alone, one signer, ECDSA with SHA-256; whatever is unclear is refused) against the one fingerprint in `key.ts`. Without a fingerprint nobody is asked. It then reads `assets/score-app.json` **in the signed file**, which the build writes: name, build, version, and `needs`, the level of Score that the app wants. An app with a higher level than `APP_LEVEL` is held back. The file lies in `android-app-github`, apart from the person's own folder, and is checked again each time it is read.
**Who is told:** since 0.4.1 the app says with each request who signed it (`x-score-app-key`), and a fetched app is offered only to one of the same key. An older or a trial app says nothing and hears nothing, so it never fetches what it would have to refuse.

**An app that is too old** (426) shows Score's sentence and the same steps, for `/hello` and `/update` answer an app of any age.

**The licences** under You › This phone are made by the build from the list of what goes into the release (`app/licences.gradle.kts`): each library with its licence and text. A test compares the page with that list, and the build stops at a licence that isn't allowed. OkHttp brought Mozilla's list of public suffixes, under the MPL and named in no POM; the app needs no cookies, so the list was taken out.

## Files, pictures, speaking

Android's own pickers hand over what the person picks, so the app has no right to storage. A picture is painted anew at up to 3,000 dots a side and under 7 MB (Score takes 8, Anthropic 7.5): place, time, camera and name stay behind; a moving GIF stands still. **Other files go as they are, with all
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

## What a reply draws (decision 284; `core/words/Drawn.kt`, `core/drawn/`, `model/Drawings.kt`, `drawn/`, `ui/DrawnCard.kt`)

A block that is a whole HTML page, a whole SVG or a Mermaid diagram is drawn in the chat at once; a few lines of HTML stay code. The rule and the titles are the web's (`packages/contract/src/drawn-blocks.ts`; `DrawnTest` goes through the same examples). The text is in the message already, so this works with any Score from level 1 on.
What a reply names, `![words](chart.svg)`, needs Score's route `/drawn/:n`: a PNG, JPEG, WebP or GIF is a picture as others are, an SVG or a page is drawn like a block. An older Score doesn't send `drawn`, and the words of the picture stand there as before.

**Who made it** stands first and strong, in the chat and where it fills the screen: "Page by …", "Drawing by …", "Diagram by …", or "From a reply" when the agent isn't known. That line is Score's. Its title is the page's own, so it stands below and quiet; without one the line stays empty and keeps its place.

**Nothing moves.** The space is fixed by the kind alone: under a head of 52 (more with large letters) a page has 390, a drawing 300, a diagram 240, and all of it never more than 60% of the window. In it stand "Drawing when the reply is done", "Drawing…", the drawing, or its code with one sentence when it can't be drawn. "Code" and "Drawing" change what is in the space. "Open" fills the screen, two fingers make it larger, and Back leads to the same place in the chat.
A finger on a drawing or a diagram moves the chat; on a page it moves the page when that goes on below. A page gets no keyboard.

**Who may draw** (`Turns`): Android draws all pages of an app in one other process, so one page that never ends holds up every other. They begin one after the other, only the eight that came last are live, and only what the list has on the screen or just beside it. One that doesn't begin within ten seconds, or later doesn't answer for ten, is stopped with that process, and the others are drawn again.
Whose fault it was isn't always known. What was beginning with no page beside it is given up. When a page with scripts already stood there, what was beginning is tried once more alone: if it hangs again it is given up, if it is drawn the pages get a strike. They get one too when nothing was beginning. At the second strike a page is given up, also a good one that stood beside a bad one both times; a drawing without scripts never is for another's fault. So a page that hangs just after its first picture is stopped after two rounds, and it always ends. A drawing that hangs beside such a page takes some 20 seconds to stop instead of ten. What was given up stands as its code, and isn't tried again until the person presses "Drawing".
Where Android gives a page no process of its own, nothing is drawn. The end of that process never ends the app (`onRenderProcessGone`). Behind the lock, off the screen and after unlinking nothing is live.

**Limits:** 1 MB for a page or an SVG, 20,000 signs for a diagram, 30 drawings in a message; an SVG that would unfold to more than 200,000 shapes, or that can't be counted because a name that it uses isn't written plainly, is shown as its code (`Heavy.kt`, as `svg-weight.ts` has it; `heavy-svg.json` holds the examples of both). A count can't foresee everything: what slips through ends with its process after ten seconds. The count runs beside the chat, once for each text; the drawing's space stands there from the beginning, and the code comes into it (`Drawings.kt`).
**Long texts are read by hand,** not match by match: on Android, unlike on the JVM of the tests, each match but the first of a Kotlin `Regex` copies the whole text, and 80 kB of an SVG made for it held up the app for minutes. `PromisesTest` refuses `findAll`, `find` and `matchAt` from a place on, and `replace` with a block. `ByHandTest` holds each reader against the expression that says the same.
**A page with a script from outside itself** would most often be an empty box, for it gets no file. It stands as its code with "This page needs files from outside, so here is its code.", and "Drawing" draws it all the same (`needsFiles`). A missing font or style sheet alone doesn't count.

**Mermaid** is the file that its makers publish, among the assets, with the web's version and its SHA-256 in `PromisesTest`; its settings are the server's (`diagram-frame.ts`, `WallsTest`). It runs once per diagram and look, behind the same walls as a page. What comes out is drawn as any other SVG: a picture, without scripts or links. To change the version: take `dist/mermaid.min.js` of the version in `pnpm-lock.yaml`, then the name in `CompanionApp.kt`, the sum in `PromisesTest`, its two texts in `app/licences/` and its line in `licences.gradle.kts`.

**The walls** are the page that Score's own server puts around a page (`page-view.ts`, `page-guard.ts`), word for word: `core/src/main/resources/walls.json`. **After every change of those two files run `node apps/android/door/make-walls.mjs`;** `WallsTest` fails until then. What only a phone needs is in `drawn/phone.js`, and the view's own rules in `DrawnView.kt`, `Silent.kt` and `Nowhere.kt`. Why each is there: `docs/threats/android-app.md`.

## You, Reports and Agents (decision 235; `model/UnderYou.kt`, `model/Settling.kt`, `ui/YouPlace.kt`)

"You" is a list of ways: Reports, then Settings with Agents and This phone; what stood under You before is This phone. Each page is a `Page` (a kind, and what it is about) with the page above it, so Back goes one step at a time, and the place outlives a turn, the end of the app and the lock.
The bar stays one level under You. **A new page** is a `PageKind`, a line in `YouPlace.kt` and one in `UnderYou` of `Places.kt`; what it reads is a `Look`, which `Live.kt` reads while it is on the screen.

Reports are read again at most every 30 seconds while something changes, agents every 2, models only when their page opens. When Score takes too long over one of these, the page says so and nothing else suffers: `isOfOnePage` in `core/net/Attempt.kt` keeps the door from asking again right away, and only when `/hello` is silent too is Score "not reached". A figure from before stays, with its time, while Score isn't reached. The app adds nothing up: every amount is Score's.
Pausing goes at once; resuming and another model go through the finger, with `core/answer/AgentsYes.kt`. Each names what the page showed, and the question for the finger names the connection of a model when two have it or it is another than now. After 409 `changed` the page is read again and says so. Only one of these acts is on its way at a time.
A Score without these routes answers 404 `not_found` "Couldn’t find that."; then the page says that Score is older than the app, and the rest goes on.

## Screens (decision 237; `core/screen/`, `model/Watching.kt`, `ui/screen/`)

The live picture of an agent's screen: a list under You, a card on Home while one is in use, a line "Watch …" in a chat and on a task, and one page with the steps and Stop. That page lies over all others (`Nav.screen`), so Back leads to where the person came from. Nobody can type into a screen from here.

**How often is asked** (`Rhythm.kt`; `Spot` is the table):

| | Free network | One that Android counts |
|---|---|---|
| On its page | 1 s, small | 3 s, small |
| Zoomed, or the whole phone | 1 s, full | 4 s, full |
| On Home, in the list | 5 s, small | 15 s, small |
| Nothing has changed for 30 s, or no answer | 3 s at least | 6 s at least |

One question at a time for all of them, over a fourth connection (`Doors.screens`), so nothing waits behind a picture. Of several that are due, the one that has waited longest goes first, so each has its turn on a slow line. With each third picture the page's steps are read too. Asked only for what somebody can see: the page on top, no sheet over it but Stop's, a part of the picture in the window, the app open and in front. Else the question is dropped at once, and the connection closed after 15 seconds. On a network that counts it says "Slower on mobile data", and after ten minutes without a touch "Paused to save data. Press to go on."
"Live" stands there only while Score has answered within twice that time and 5 seconds; "still the same" (204) is an answer. After that: "Not live, 19:38", and the last picture stays.

**What a picture weighs,** measured with six made-up pages at 1440 × 900: small 76 to 766 KB, 126 in the middle; full 130 KB to 3 MB, 220 in the middle. Making one costs Score 2 to 15 ms (small) or 7 to 56 ms (full), once for all phones that look. One phone that looks at a screen that changes all the time takes about 2% of one core. So an hour of constant change on mobile data is about 150 MB, and an hour of a page that is read almost nothing.

**Memory only.** The last picture of each screen in view, nothing in a file, and all of it gone when the app leaves the screen. It must be a PNG of at most 4096 × 4096 dots, which is looked at before anything is unpacked. While a screen is on the phone there is no picture of the app in the recent apps, whatever "Hide details" says. **On Android 10 to 12 that also stops the owner's own screenshots of these pages.**

**Stop** is for the work that stood there when the button was pressed; another one that began while the sheet was open isn't ended. It carries a key, so pressed again after a lost answer it is one Stop. While the work goes on it says "Stopping…", and after 10 seconds "Stop again": the same key, and Score asks the engine once more. That a work has finished is said only when Score said so; while somebody has control, or without an answer, the sheet says that instead.
Over the list stands "Live now" only when all in it can be watched, else "In use", as under You.

## Knowledge (decision 238; `core/note/`, `model/Notes.kt`, `model/NoteSaving.kt`, `ui/note/`)

A line on You leads to the folders, a search box and the tags; a note, "Quick note", "Older versions", "Recently deleted" and what an agent remembers (also from the agent's page) are pages under it. Back from a note leads to the list. The list stays in memory and is read again when the stream says `note`, at most every few seconds.

**The text is the only truth.** A note is its Markdown as Score sent it; a picture in it is one sign, U+FFFC. `piecesOf` tiles it: properties, tables, code, HTML, pictures, and between them stretches of up to some 3,000 signs. Each piece is a line of the list; a stretch is one ordinary Android field (`StretchField.kt`), a cell of a table too. So the keyboard, autocorrect and TalkBack work as anywhere. A field only *hides* its marks (`marksOf`), except those the caret stands at. What a field says becomes the smallest change of the text (`Shown.changeTo`): the line ends, odd spaces and all that wasn't touched stay byte for byte, and a table that isn't regular is shown as it is written. Nothing is ever written from a parsed form.
**A letter goes to the place its caret was in when it was typed.** That place is a number in the text, and every change from elsewhere moves it (`Change.moved`); `Laid` says which piece and which field it is in then. A piece that is written in keeps its field, and stays a grid, a field or code until it is left. **Nothing is cut anew under a finger or a word:** leaving a field only marks the note, and the cut comes when nothing is pressed and no word is composed; the field written in keeps its identity through it, and earlier cuts stay where they were. When lines come in above, the field is fetched back into the list and the page stays where one reads. Long code (over some 3,000 signs) is several fields, and a table one item of the list for each row, so only what is seen is drawn.
Between keyboard and field stands `Keys.kt`: Backspace over the edge of a field or behind a drawn mark, line ends for keyboards that read the text, and pictures.

**Saving, so that no letter is lost.** 300 ms after a letter it lies sealed on the phone (`Drafts`), a second after the last one it is on its way, and at least every ten seconds. One save at a time for each note.

| What happens | What the phone does |
|---|---|
| no answer to a save | reads the note; when the words are in it, all is well and nobody is asked |
| somebody else changed it (409 `changed`) | joins by lines (`joined`) and saves against the new text; the page says that both are in it |
| both changed the same place | a sheet, once: "Keep both", "Use mine", "Use theirs"; put away, a line on the page leads back to it. Until then both are kept. When Score couldn't keep the other text in Older versions (`history`) the page says so |
| the note is gone | what was written can become a new note |
| a text becomes a note of its own by one of these two ways | the draft keeps which note it came from (`from`) and Score is told, so the copy of a hidden note is hidden too |
| no network, or Knowledge is off | the words wait, also through the end of the app; Knowledge and Unlink say how many notes do |
| a yes with `nowHidden` (a new note, another folder or name, an older version, one brought back) | said once, in one sentence with the rest: agents can't read this note now, and it is opened to them on the web. Missing: false |
| Score refuses the words | its sentence, and "Save as a new note" |

While a word is composed nothing that came from Score moves under the keyboard: it is taken in when the word is done, or has rested for three seconds; nor does it under a finger. Who writes without a pause gets it within ten seconds. A name is changed only when its field is left with other words in it; a title is cut to Score's 300 signs. "Saved in Inbox" is said when Score has the note, before that "Kept on this phone". Unlinking first sends the memories to be forgotten, for at most four seconds, and says when one may still be remembered; then it ends all that is under way (`Jobs.kt`), also a picture that is being painted, and tells Score. New notes, moving, deleting and bringing back carry a key and count once.

**Pictures** come from the photo button (Android's picker, or the camera), from the clipboard, from the keyboard, and by "Share to Score" as a new note. Each is painted anew, at most 1,600 dots and 1.5 MB, so its place and its name are gone; then it lies sealed beside the draft, is shown at once, and goes to Score before the text that has it. One that Score refuses twice is left out with a sentence, and the words go. Pictures of a note are asked for when they are seen, and are in memory only.

**What an agent remembers** can be corrected or forgotten line by line. Forgetting is final in Score, so the phone waits eight seconds with it while "Undo" stands there, for each line by itself; leaving the page sends it. An app that ends in between does it at its next start and says so. The same words twice in one note go only together, for Score forgets words: when one of them is undone both stay, and the page says why. So a forget is written down only when all of them were pressed, with how many there were; at the next start the memory is read first, and when the words stand there more often than that nothing is forgotten, and the app says so. Score may answer 409 `not_forgotten`: then the line stays, says so, and has "Try again" with a new key.

**Not here:** words on the same line as a picture (the page says so), renaming folders, files other than notes, properties, who may read a note, clearing the bin. Notes over 256,000 signs, and those that aren't clean text, are only read.

## Seams for the next parts

- What a newer Score offers that this app doesn't know (a move that asks something new, a Start card with a new field) is not shown as a button; the page says that it is for the web.

## Different from the mock-up, on purpose

No "Type the address instead" (Score can't link without the code), no calendar or mail in the day's card (the API has none). "Unlink this phone" for "Remove this phone".
On the board: a sign to search beside the bell. A new task has a second box for more words, "I want to check the result" for "Tell me when it is done" (the latter is a wish of the whole phone, under This phone), and "At a time" and "After other tasks" for one ready time and one ready task. A file is saved, not shared.
One more line, "Lock this app": the mock-up says the time can be changed. Agents have Score's own shapes. The steps line says "5 steps" without a time, for the API has none; opened it names the tools, not what they did. The arrow to send is grey while there is nothing to send. A result has its words and files, without
the mock-up's figures and without "Checked by reviewer": the API has neither. Code is in the phone's own font.
In the bell: "Refuse" and "Allow 2", Score's own words, for "Keep all" and "Trash 2"; each call as it is sent stands under its names. A notification has "Look and approve" for "Approve", and no words on a locked phone. New are the row "How this phone is told" and the card on Home that asks for it once.
In "Share to Score": also rooms and "New task", the microphone, "Read all of it", "Open the chat", and "On its way" while Score isn't reached. That a notification comes is said only when one will. With large letters the name of a chat takes up to three lines.
Under You: "in 7 days" for "this week", for that is what is counted. "You pay your plan, not this amount." for "Your subscription covers it.", which Score can't know; "≈" before that amount. The question before Pause all says what waits (tasks that haven't begun, repeating work, agents made later) and that a running task finishes its current step.
While everyone is paused, an agent's page has a way to Resume all in the place of its switch. A model's line names its connection, how much it takes at once and when its price isn't known; more than twelve models can be searched. With large letters the bars are lines with an amount. Unlink, lock and "This app" look as before.

Screens: "34 earlier" folds the steps above the last six, else the newest would lie below the edge. The sheet of Stop names the work. "Open the task" where a work has no chat. A tablet that stays upright has the buttons of the whole screen under the picture.

Knowledge: folders by their names, with Memory last. In the bar over the keyboard Photo stands behind Checkbox, not at the end: there it was out of sight. Both bars begin with Undo, and the space between the signs is such that the edge cuts one of them in half, so it is seen that the bar slides. Turned, with large letters, the bar under a note has its signs without words. A picture that was pressed has "Keep it" and "Remove". When somebody else wrote meanwhile the page says so without a name, for the API has none. "New note" in "Share to Score" when only words and pictures came. "Older versions" shows a version as it is written, marks and all.

## Tests, and what they can't show

For the yes for the job: `ForJobTest` in `core` (any order of reading and changing), `ForJobPressingTest` (on the real sheet: what opens when, that nothing moves, the largest letters), `DecidingTest` and `AnswerTest` (the real door).

For notes: `NoteTest`, `JoinTest`, `SavingTest` and `OddNotesTest` in `core` (random texts, writers and lost answers; the odd notes are those of the server's tests), `NoteWritingTest` (a made-up keyboard over the field's own connection), `NotesTest` (the model, with ends of the app) and `NotePressingTest`; `LaidTest` and `OpenNoteTest` for the place of the caret, `NoteCaretTest`, `NoteRepairsTest`, `NoteKeepingTest` and `NoteForgetTest` for what reviews found, `NotePressTest` for the keyboard staying where one pressed (any order of writing, pressing and leaving; `score.rounds` sets how many), `NoteBarsTest` for the bars at each width, `NoteLongTest` for long tables and code (it prints what a letter takes). How long one letter takes was measured on an emulator only; `Measure.kt` in the tests has the means for a phone.

`:core:test` and `:app:testDebugUnitTest` run on the JVM; `:core:contractTest` starts Score's real door (`apps/android/door/open-door.session.mjs`) under the server's own test guards. `NotesWithScoreTest` there asks each route of notes and memory; it is skipped as long as `packages/contract/src/phone-notes.ts` isn't in the repository. The screens are drawn by Robolectric with Android's own graphics, in both looks and two sizes of
letters. `BreakingTest` sends 60 messages through a wire that breaks at any byte while the app "ends" now and then, and finds each once, in order, with its files. `SendingTest` does the same with a store that fails at any reading or writing. **Only a real phone shows:** the Keystore and its secure chip (above all whether Android's TLS signs with such a key), the finger, the camera, the picture in the recent apps, windows laid over the app, the pickers, the recogniser, the keyboard, the release build at work, drawings in the phone's own WebView and two fingers on them, sharing from other apps and Android's list of apps to share with, Android's installer, the battery, and all of being told: Doze, a restart, makers' battery savers.

**On an emulated Android.** The JVM lets a program do what Android ends it for, so before an app goes to a person it is linked and used once on Android itself: the emulator with `system-images;android-34;aosp_atd;x86_64` against `open-door.session.mjs`, without a camera (a build for that one try takes the code from its starting intent; it is never committed). That found NEW A6-1: ending a TLS connection writes to the network, and on the thread of the screen Android ends the app for it. `Line` ends its connections on a thread of its own, and `ScreenThreadTest` holds that. That image has no screen lock, so approving isn't tried there.
**Pages were tried there too,** with a server that listens and a count of every packet: a page that tries `fetch`, pictures, forms, another address, WebSocket, WebRTC, windows, workers and frames reached nothing. That found NEW P-1: for a page with fields to fill in, the WebView itself asked a server of Google about them, past every wall around the page. Since then `Nowhere.kt` leads all that a WebView sends to a closed port of the phone, and without that nothing is drawn. The image draws only after `setprop debug.hwui.drawing_enabled 1`, and its WebView is an old one (113).
`apps/android/HANDS-ON.md` goes through the most important of them, `HANDS-ON-TESTERS.md` through all.
