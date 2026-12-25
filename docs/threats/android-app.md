# Threats: the Android app

Decision 234, parts A1 and A2. The other half, what a stranger or a linked phone can do at Score's door, is in `app-door.md`. Tests are in `apps/android/`: `PromisesTest` reads the finished manifest of the release and
every line of the app's own code; the others run it. **What only a real phone can show is marked "phone".**

**What has to hold:** whoever has a copy of the app's files has nothing. Whoever has the unlocked phone can read, and can't approve without the owner's finger. No other app gets a word out of it or a press into it.

| Attack | What stands against it | Shown by |
|---|---|---|
| **Lost or stolen phone, locked** | The keys are in the Keystore and can't be taken out, in a secure chip of their own where there is one. Remove it in Score: its connections end at once and it reads nothing more. The app deletes its link when Score still tells it so; when it is only hung up on, it says that and keeps the link, which is worth nothing then | phone; `LinkWithScoreTest` "Remove" |
| **Lost phone, unlocked** | The app asks for the finger or the phone's PIN at each start and after 5 minutes away (at once, 5 or 30); the clock is one that can't be set. Approving needs the finger or face each time, not the PIN, and a finger added later ends that key. The clock for quiet hours closes when the app locks | `KeepTest`, `AppModelTest`, `KeysTest`, `PressingTest`; phone |
| **Files copied, a backup, a transfer to a new phone** | The link: Score's key hash, its addresses, two wishes. Besides it only messages that wait to be sent, with their files, until Score has them. All of it AES-GCM with a Keystore key, each waiting file under a key of its own that lies in the sealed list; in the folder that backups leave out; backup and transfer are off besides. What was read from Score is in memory only | `KeepTest`, `VaultTest`, `OutboxTest`, `PromisesTest` "nothing is backed up", "stores sealed files only" |
| **After unlinking** | The link, what waited to be sent and its files, and all three keys are deleted, also when Score can't be reached; then the app says that the phone must be removed there too | `KeepTest`, `AppModelTest`, `LiveTest` "unlinked" |
| **Somebody in the middle, a wrong Wi-Fi, a company's or a state's authority** | One trusted key, by its hash from the QR code. No authority is trusted, not even the phone's own; no TLS 1.2, no plain HTTP, no way round, and no proxy that the phone is set to. Another computer at the same address hears not even a path | `DoorTest`, `FailureTest` "no proxy" |
| **A false Score while linking** | It must have the key of the QR code *and* prove the secret in it before the number is shown. The secret is wiped from memory at the end, however it ends | `LinkerTest`, `ProofsTest`, `LinkWithScoreTest` |
| **Somebody says yes to a phone that has gone** | Cancel and leaving the app end linking on the phone and at Score; Score takes no yes for a phone that isn't connected. If the yes was faster, the phone unlinks itself | `StopLinkingTest`, `SwitchesTest`, `LinkWithScoreTest` "Cancel"; `linking-stopped.test.ts` |
| **What a person sends when something fails** | The short code holds kinds of errors and version numbers, never the words of an error, which can hold an address | `FailureTest` "none of their words", `KeysTest` |
| **A made-up QR code** | Only the exact shape is taken, and for linking only addresses of a home network. It could still lead the phone to a stranger's own Score: that person would then have to say yes there, and the phone would show their agents, not yours | `LinkCodeTest` (properties) |
| **Other apps' calls** | Only the launcher can start the app, and the app reads nothing of what comes with the start. No deep links, no service, receiver or provider for others; a library's own receiver was taken out | `PromisesTest` "other apps can start the launcher" |
| **A window laid over the app** | Android 12 and later: such windows are hidden while the app is in front. Before that: presses that come through a window aren't taken | `WindowTest`; phone |
| **The recent apps, screenshots** | While "hide details" is on, and until the app knows, there is no picture of any screen in the recent apps. On Android 10 to 12 that also stops screenshots | `WindowTest`; phone |
| **A copied or changed app** | Android takes an update only with the same signature. A false app under another name has to be linked by the owner. Score can't tell a real one: that would need Google's check or Android's key attestation, and there is no field for the latter yet | open |
| **A message sent twice, or never** | One key for all its tries, stored before it goes; Score knows it again. It can be taken back only while Score can't have it | `OutboxTest`, `BreakingTest` (real door, a wire that breaks anywhere) |
| **An agent's message that wants to do something** | It is drawn as words: no HTML is run, there is no WebView, and no picture is loaded from an address in it. A link opens nothing by itself: a sheet shows the computer's name (foreign letters as `xn--…`) and the whole address; only `http` and `https` without a user name in them go to the browser | `MarkdownTest`, `ChatPressingTest` "a link asks", "a page and a script" |
| **Words of somebody else inside an agent's message** | "Written by somebody else" stands above them | screens |
| **Where a photo was taken** | Every picture is painted anew before it is stored: place, time, camera, notes and the file's name stay behind, also when it is picked as a file. What can't be read as a picture though it begins like one isn't sent | `PicturesTest` |
| **The voice** | Only Android's recogniser on the phone, never the one that may ask a server; without it, and on Android 10 and 11, there is no microphone. It ends when the app leaves the screen, and nothing said is sent by itself. That Android keeps its word is Android's | `DictationTest`, `PromisesTest`; phone |
| **Other files on the phone** | No right to storage. Only what the person picks in Android's own picker comes in, and only where they say it is written | `PromisesTest` |
| **Logs, crash reports, analytics** | None in the app's code; the release has the libraries' log calls taken out. Nothing is sent anywhere but to Score | `PromisesTest` "writes no log" |
| **A library that turns bad** | Few, pinned, every file compared with its SHA-256 at each build. Gradle's own is the published one; the others are those of the first fetch | the build stops |
| **An answer made to break the app** | Size, kind and shape are checked first | `ShapesTest`, `DoorTest` |

**What is left.**
- **A rooted phone**, or one with a flaw in Android: whoever is root while the app is open can read the screen and memory, and can use the TLS key as the app does. The key itself stays in the hardware, and so does the rule that approving needs the finger; but a false screen
  could ask for it. The app doesn't look for root, for such a look is easily fooled.
- **The app's lock** is a screen, not a key: it stops a person, not a program. While it is locked the lists and messages last read, and what is typed, stay in memory.
- **A phone without a screen lock** opens the app at once, as it does everything else; without a strong fingerprint or face it can't approve.
- **The keyboard and the accessibility services** the person has chosen see what is on the screen.
- **The debug build** can be read out by a computer that the phone allows for USB debugging. For daily use make the release.
- **A file that was saved** lies where the person put it, readable by whatever may read there. **Other files than pictures** go to Score as they are, with what they say about their writer.
- **An approval in a chat or behind the bell** can only be read here until part A3, and says where to answer.
- **Rights:** network, camera, microphone (the last two are asked for when first used), finger, hiding of other windows. The first one opens the whole home network to the app too (Android 17 asks only apps made for it); it speaks only to the addresses in the QR code, and only after the key was right.
- **The approval key** isn't bound to the unlocked phone besides the finger: before Android 15 that made it fail on phones unlocked by a weaker face, and each use asks for the finger anyway.
