# Threats: the Android app

Decision 234, part A1. The other half, what a stranger or a linked phone can do at Score's door, is in `app-door.md`. Tests are in `apps/android/`: `PromisesTest` reads the finished manifest of the release and
every line of the app's own code; the others run it. **What only a real phone can show is marked "phone".**

**What has to hold:** whoever has a copy of the app's files has nothing. Whoever has the unlocked phone can read, and can't approve without the owner's finger. No other app gets a word out of it or a press into it.

| Attack | What stands against it | Shown by |
|---|---|---|
| **Lost or stolen phone, locked** | The keys are in the Keystore and can't be taken out, in a secure chip of their own where there is one. Remove it in Score: its connections end at once and it reads nothing more. The app deletes its link when Score still tells it so; when it is only hung up on, it says that and keeps the link, which is worth nothing then | phone; `LinkWithScoreTest` "Remove" |
| **Lost phone, unlocked** | The app asks for the finger or the phone's PIN at each start and after 5 minutes away (at once, 5 or 30); the clock is one that can't be set. Approving needs the finger or face each time, not the PIN, and a finger added later ends that key. The clock for quiet hours closes when the app locks | `KeepTest`, `AppModelTest`, `KeysTest`, `PressingTest`; phone |
| **Files copied, a backup, a transfer to a new phone** | One file: Score's key hash, its addresses, two wishes. No name, chat, task or secret. AES-GCM with a Keystore key, in the folder that backups leave out; backup and transfer are off besides. What was read from Score is in memory only | `KeepTest`, `PromisesTest` "nothing is backed up", "stores in one file" |
| **After unlinking** | The file and all three keys are deleted, also when Score can't be reached; then the app says that the phone must be removed there too | `KeepTest`, `AppModelTest` |
| **Somebody in the middle, a wrong Wi-Fi, a company's or a state's authority** | One trusted key, by its hash from the QR code. No authority is trusted, not even the phone's own; no TLS 1.2, no plain HTTP, no way round, and no proxy that the phone is set to. Another computer at the same address hears not even a path | `DoorTest`, `FailureTest` "no proxy" |
| **A false Score while linking** | It must have the key of the QR code *and* prove the secret in it before the number is shown. The secret is wiped from memory at the end, however it ends | `LinkerTest`, `ProofsTest`, `LinkWithScoreTest` |
| **Somebody says yes to a phone that has gone** | Cancel and leaving the app end linking on the phone and at Score; Score takes no yes for a phone that isn't connected. If the yes was faster, the phone unlinks itself | `StopLinkingTest`, `SwitchesTest`, `LinkWithScoreTest` "Cancel"; `linking-stopped.test.ts` |
| **What a person sends when something fails** | The short code holds kinds of errors and version numbers, never the words of an error, which can hold an address | `FailureTest` "none of their words", `KeysTest` |
| **A made-up QR code** | Only the exact shape is taken, and for linking only addresses of a home network. It could still lead the phone to a stranger's own Score: that person would then have to say yes there, and the phone would show their agents, not yours | `LinkCodeTest` (properties) |
| **Other apps' calls** | Only the launcher can start the app, and the app reads nothing of what comes with the start. No deep links, no service, receiver or provider for others; a library's own receiver was taken out | `PromisesTest` "other apps can start the launcher" |
| **A window laid over the app** | Android 12 and later: such windows are hidden while the app is in front. Before that: presses that come through a window aren't taken | `WindowTest`; phone |
| **The recent apps, screenshots** | While "hide details" is on, and until the app knows, there is no picture of any screen in the recent apps. On Android 10 to 12 that also stops screenshots | `WindowTest`; phone |
| **A copied or changed app** | Android takes an update only with the same signature. A false app under another name has to be linked by the owner. Score can't tell a real one: that would need Google's check or Android's key attestation, and there is no field for the latter yet | open |
| **Logs, crash reports, analytics** | None in the app's code; the release has the libraries' log calls taken out. Nothing is sent anywhere but to Score | `PromisesTest` "writes no log" |
| **A library that turns bad** | Few, pinned, every file compared with its SHA-256 at each build. Gradle's own is the published one; the others are those of the first fetch | the build stops |
| **An answer made to break the app** | Size, kind and shape are checked first | `ShapesTest`, `DoorTest` |

**What is left.**
- **A rooted phone**, or one with a flaw in Android: whoever is root while the app is open can read the screen and memory, and can use the TLS key as the app does. The key itself stays in the hardware, and so does the rule that approving needs the finger; but a false screen
  could ask for it. The app doesn't look for root, for such a look is easily fooled.
- **The app's lock** is a screen, not a key: it stops a person, not a program. While it is locked the lists last read stay in memory.
- **A phone without a screen lock** opens the app at once, as it does everything else; without a strong fingerprint or face it can't approve.
- **The keyboard and the accessibility services** the person has chosen see what is on the screen.
- **The debug build** can be read out by a computer that the phone allows for USB debugging. For daily use make the release.
- **Rights:** network, camera, finger, hiding of other windows. The first one opens the whole home network to the app too (Android 17 asks only apps made for it); it speaks only to the addresses in the QR code, and only after the key was right.
- **The approval key** isn't bound to the unlocked phone besides the finger: before Android 15 that made it fail on phones unlocked by a weaker face, and each use asks for the finger anyway.
