# The Android app

`apps/android`, a Gradle build of its own. How to build it: `apps/android/README.md`. What it may ask Score: `docs/APP-API.md`. Threats: `docs/threats/android-app.md`. Decision 234.
This is part A1, the shell: link, unlock, four places that read real lists, settings of this phone, unlink.

## Two modules

- `core` is plain Kotlin and knows no Android: the QR code, the proofs, linking, pinned TLS, the choice of address, the shapes of the API, the stored record, the lock's
  clock. So all of it runs in tests, and against Score's real door.
- `app` is what needs a phone: the Keystore, the camera, the system's question for a finger, the screens. `model/AppModel.kt` is the only place that decides which screen is shown.

`core` gets the phone's keys as `PhoneIdentity` and `ApprovalKey`, and its safe as `Sealer`. In the app they are handles of the Keystore, in tests keys in software.

## The way to Score

One class builds connections, `PinnedTls`: TLS 1.3, one trusted key, no authority, no redirects, no cookies, no proxy, no cache. `Door` chooses the address:

| | connect | an answer |
|---|---|---|
| at home, each address | 1.5 s, all together 3 s | 8 s |
| outside | 8 s | 15 s |

The home address that worked last comes first. When a connection ends, or the app comes back to the screen, it begins at home again. When nobody answers: 1, 2, 4 … 60 seconds. While somebody
looks, the lists are read again every 30 seconds; the stream of the API is part A2 and A3.

A request that got no answer is asked again over a new connection and at the next address, so it may reach Score twice. This part sends only what may arrive twice (settings, unlink). **A2 to A4 must send the API's own key against doing
something twice** with each message, task and answer.

**Off the screen nothing runs,** with one exception of a few seconds: what was pressed just before still arrives, and linking that is cut off tells Score so.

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

## Seams for the next parts

- **A2 Home, Chats:** the mock-up's last words on each room row need a field in `GET /chats`, which has none; until then a room that waits says what it asks, the others who is in them. The card with a finished task's result needs
  one too. Replace `HomePlace` and `ChatsPlace` in `ui/Places.kt`; `Told` and `Door.ask` stay. The stream needs a second `Line`.
- **A3 The bell:** `NeedsSheet` only shows; its questions aren't pressable yet, and say so. Answers go through `ApprovalKey.sign`, which exists and asks for the finger; the digest of the card is still to be written, with the vectors of
  `apps/server/test/fixtures/phone/proofs.json`.
- **A4 Tasks:** replace `TasksPlace`.

## Different from the mock-up, on purpose

No "Type the address instead" (Score can't link without the code), no box to write in, microphone or "New task" yet, no calendar or mail in the day's card (the API has none). "Unlink this phone" for "Remove this phone".
One more line, "Lock this app": the mock-up says the time can be changed. Agents have Score's own shapes.

## Tests, and what they can't show

`:core:test` and `:app:testDebugUnitTest` run on the JVM; `:core:contractTest` starts Score's real door (`apps/android/door/open-door.session.mjs`) under the server's own test guards. The screens are drawn by Robolectric with Android's own graphics, in both looks and two sizes of
letters. **Only a real phone shows:** the Keystore and its secure chip (above all whether Android's TLS signs with such a key), the finger, the camera, the picture in the recent apps, windows laid over the app, the release build at work, and the battery.
`apps/android/HANDS-ON.md` goes through them.
