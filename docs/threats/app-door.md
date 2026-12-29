# Threats: the door for the Android app

Decision 232, part A0. The door is one TCP port that the owner forwards from the internet to a computer on which Score can run commands. This note
lists who could try what, what stands against it, and which test shows it. Tests are in `apps/server/test/phone/` unless a path stands there.

**What has to hold:** nobody without a key that the person linked by hand gets a byte of HTTP read. Whoever has a linked phone can do what the list
of routes says, and nothing else. A phone alone, without its owner's finger, can't approve.

## Strangers on the internet

| Attack | What stands against it | Test |
|---|---|---|
| Looking for a page, a login or a version | TLS 1.3 with a key on both sides; without a known key the connection ends before HTTP. The certificate names nobody (`CN=local`) | `listener.test.ts` "nobody else gets a byte", "the certificate says nothing" |
| Another protocol, plain HTTP, TLS 1.2, a proxy request, `CONNECT`, an upgrade | Node's TLS ends it; there is no listener for upgrades | `listener.test.ts`, `door-routes.test.ts` "no other method, path, host or trick" |
| A certificate of one's own, a copied certificate without its key, the web's authorities | Only the SHA-256 and the bytes of the public key count; TLS 1.3 proves that the other side has the key | `listener.test.ts` "nobody else gets a byte" |
| Certificates that take long to check: OpenSSL checks every signature of a chain before Score may ask whose key it is | Bytes are counted between the socket and TLS: 4,096 for the first message, 2,048 from Score's answer to the end of the handshake. Of all connections together one piece goes through in each round of the event loop. More than one certificate is refused. What comes beyond the limit waits outside OpenSSL and goes on only after the key was let in; if the handshake isn’t done within the limit, the connection ends | `narrow.test.ts`; `narrow-pieces.property.test.ts`; `flood.test.ts` "slow to check" and "the same at the listener for linking" |
| A small compressed certificate that becomes a large one | Score's request for a certificate offers no compression, so TLS allows none | `narrow.test.ts` "never asks for a compressed certificate" |
| A P-256 key written in another way, to pass as another one | One spelling: a fixed head of 27 bytes and an uncompressed point | `certificate.test.ts` "only P-256 in its one spelling" |
| Playing back a recorded connection; going on from an old session | TLS 1.3 without early data and without tickets | `listener.test.ts` "recorded on the way", "nothing of an earlier connection" |
| A flood of handshakes, each costing this computer work | A gate counts before the first byte is read: 32 at once in all, 4 for one address, 10 a second in all. The last three addresses of each linked phone have places of their own for a day, until it is removed | `gate.property.test.ts`, `flood.test.ts` |
| Holding every place with silent connections, to keep out a phone at a new address | When no place is free the oldest unfinished handshake of a stranger ends, never one from a linked phone's address | `gate.property.test.ts` "addresses that hold all places", "only strangers make way" |
| Slow, silent and half-open clients | 10 seconds for a handshake and for the headers, 3 minutes for a request, 2 minutes without a byte | `listener.test.ts` "who says nothing" |
| Filling memory or the log | What waits before the handshake is done is one read of a connection, 64 KB, and then nothing more is read from the network: 2 MB for the 32 that may shake hands at once. At most 1,024 addresses in memory, 24 numbers for a day of strangers, one line an hour without anything a stranger chose | `narrow.test.ts` "one read of 64 KB is held", `flood.test.ts` "silent connections that send 64 KB"; `gate.property.test.ts` "strangers are counted", `door.test.ts` "neither the key, nor" |
| Making the door fall over, and Score with it | Each error of a socket stays with it; a port that is taken or a door that can't open is a line in Settings | `door.test.ts` "when the port is taken" |
| Learning from errors | There are none: a closed connection | `listener.test.ts`, `linking.test.ts` "says nothing else" |

Measured on this computer, 3 seconds each: 7,473 bad TLS tries, the event loop's delay 6.1 ms at p99 and 7.9 ms at most, Score's slowest answer 2 ms. With chains of
sect571r1, P-521, brainpoolP512r1 and RSA certificates the longest round of the event loop took 14 ms at the door and 13 ms at the listener for linking; without the count of
bytes 245 and 236 ms. The tests allow 50.

**What is left.** A stranger behind the same public address as the phone can keep it out. That is everybody in the same café or hotel, and with many mobile providers thousands of
customers, for they share one address. Score sees only the address before the handshake, so it can't tell them from the phone: they use up the tries and the places kept for that address, and the phone
gets no answer until they stop or it has another address (Wi-Fi instead of mobile data, or the other way round). They get nothing else by it: they aren't let in, they read nothing, and a
connection the phone already has goes on. A flood that fills the line itself can't be stopped here; only the router or the provider can. A phone at a new address shares places and tries with everybody. In
a simulation of silent attackers a phone that needs a second got in nearly always against 40 addresses, and two times in three against 60 to 100. One that needs 8 seconds never got in against 7. A
phone at one of its last three addresses has its place. A flaw in Node's or OpenSSL's handshake would be reachable
for everybody: keep Node up to date. The handshakes run in Score's own process; a process of their own would have to pass on everything a phone says. The door can be found, and that it is a door for *something* can be seen.

## While a phone is linked

| Attack | What stands against it | Test |
|---|---|---|
| Linking from the internet | The second listener has a random port nobody forwarded, and it answers only private, loopback and link-local addresses. It is there only while the code is on the screen, five minutes at most, and only while the door is open | `linking.test.ts` "only in the home network", "it is possible only while"; `gate.property.test.ts` "only what no router carries" |
| Somebody in the middle in the home network | The phone speaks only with the key of the QR code. Both proofs are MACs over both keys with a secret of 256 bits that is in the picture only: other keys, another MAC | `linking.test.ts` "somebody in the middle", "a proof that somebody saw"; `proofs.property.test.ts` |
| Guessing the secret | 256 bits, compared in constant time, five tries | `linking.test.ts` "who doesn't know the secret" |
| Somebody photographs the screen and is faster | One phone only, and nothing is linked without the press: the name and a six-digit number stand on both screens. The number is made after the phone has said everything, so nobody can choose it | `linking.test.ts` "without the person's yes", "one code links one phone", "two at the very same moment" |
| The person says yes to a phone that has gone | The phone says when it stops. Without a connection for 3 seconds, or silent for 10, it counts as gone; a yes while it isn’t connected is refused. Only the phone that asked can stop it, or come back to hear the end | `linking-stopped.test.ts` |
| Another page or a script says yes | The browser that began it, the number that is shown, and the pairing of that browser. Beginning takes the security password | `linking.test.ts` "from the page that shows it" |
| Reading the secret later | It is in one answer that no cache keeps, in no receipt, no log and no database, and zeroed at the end | `door.test.ts` "neither the key, nor" |

**Why a second listener.** The door itself never speaks with an unknown key, not even for a moment. An equal way inside the door would have put a
path for strangers on the port that is forwarded.

**What is left.** A person who presses "Yes" for a number that isn't on their phone links somebody else. A phone on the same network whose router forwards every port to this computer
("DMZ") doesn't change the rule: the sender's address decides, not the port. A router that rewrites the sender's address of forwarded connections to its own makes strangers look like the home
network. Linking still isn’t forwarded, and the secret, the tries and the yes still stand; but at the door the strangers then share the phone’s address, and a flood of theirs can keep the phone out.

## Somebody with a linked phone, or on it

| Attack | What stands against it | Test |
|---|---|---|
| Reaching anything else of Score | An application of its own, and a list of 56 routes written by hand: a route that isn't on it can't be added. What its files may use of Score is a list too; since A4 it has four that read: a task's own row, the turns of its last try, the setting for looking at results and whether a task has to be read first. What it takes of the board's modules is listed by name, for they hold writers too. Since A5 also the one that marks what a person passed on from another app. Since decision 235 those that read who is paused, an agent's name and model, and the figures of Reports, each by name; since decision 237 two that read whose work is on a screen: pausing, resuming and the model go through `context.ts` too. Of Knowledge it takes the ways named in `NotesForPhones` (decision 238), without the one that sets who may read a note. Everything that changes a task goes through the seam in `context.ts`. No page, file, cookie, hook, MCP or trigger | `door-routes.test.ts` asks for every route Score has; `scripts/phone-static.test.mjs` |
| Approving without the owner | A second key that the phone uses only after its owner's finger, face or PIN, a signature over the phone, the approval and the digest of what was shown. Only *once*, never *always* | `app-approvals.test.ts` "nothing but that signature approves" |
| Approving something other than what was read | The server makes the card anew at that moment and compares; another card is 409 `changed` | `app-approvals.test.ts` "an approval that changed", `proofs.property.test.ts` "whatever is changed of a card" |
| Approving calls that nobody ticked, or a server's question that nobody read | The signature covers every call with its names, the server's words, the answer it gets, and the ticks. Without ticks it is refused. A question whose answer could be kept is answered on the web | `app-lists.test.ts`, `proofs.property.test.ts` |
| Starting work other than what was read, or a task that wasn't ticked | A Start is signed like an approval: over the phone, each ticked task and every word of its card, with whose each is and whether it may come from outside. The card is made anew in the transaction that starts it | `app-start.test.ts`, `start-signed.property.test.ts` |
| Moving a task that has moved on, or in a way that only the web may | The server names the moves that are possible and looks again in the transaction that writes: the phone, the state that was seen, the move. What needs a signature is refused without one, and so are tasks of Hermes | `app-acts.test.ts`, `task-moves.property.test.ts` |
| Starting unread work by a way round: leave it, mark it done, reopen it, ask for a change, try again, another agent | One rule in the domain, under the app and the web: what has never begun and isn't all the person's own starts only with the signature here, or on the web for the version whose text was read | `unread-start.property.test.ts` (random orders of all moves of both), `app-unread.test.ts` |
| A new task that comes late, or for an agent that isn't there | Nothing is made after `notAfter` or after its own time, and the key is looked up first. The agent is looked up for a new task and for a change | `app-acts.test.ts`, `task-moves.property.test.ts` |
| Undoing the owner's stop, or making agents cost more | Pausing needs only the link. Ending a pause, of one or of all, and another model need the signature of the second key, each with a purpose of its own, over the agent and the state that the phone showed. That state is looked at again in the transaction that writes: a yes doesn't count for a later pause. Only models of connections that can answer, from Score's own list; a name can't be typed | `app-agents.test.ts`, `agents-any-order.property.test.ts` |
| Opening up more access through an agent's settings | The five requests take an agent, what was seen, and for the model the choice; any other field is refused. The phone has no route to the agent, settings or connection routes of the web | `app-agents.test.ts` "another model", `door-routes.test.ts` |
| Reaching into an agent's screen, or seeing a person's hands on it | The four routes of decision 237 look, and stop one work. Score asks the viewer as nobody, so while a person has control there is no picture and no step, whoever that is; the lease is read again after the picture was made and right before any answer leaves, and a picture from before a change of hands is dropped. The shared browser too. A step names no command, no file and no address's query. No route takes over, types, turns on or off. Looking isn't a use: a phone left lying doesn't keep a browser on | `app-screens.test.ts`, `app-screens-review.test.ts`, `screens-source.test.ts`, `desk-join.test.ts`, `door-routes.test.ts` |
| Seeing more of a page than its picture shows | What an agent did is said in the words of the web's steps, one line each; no field outside the shape leaves | `app-screens.test.ts` "no field outside the shape" |
| Making Score draw pictures without end | Each phone has a measure for pictures; more is 429 `busy`. A picture is made once for all who look, at most 4 MB. The rest of the API isn't held up | `app-screens.test.ts` |
| Ending other work than what was seen | Stop names the run and is refused when that one is over; the same press counts once. It is written down with the phone's name | `app-screen-stop.test.ts` |
| Learning keys, addresses or instructions from Reports or the agents | The answers are built field by field: names, colours, times, amounts, names of models and connections. What went wrong, title and reason, is one line without known keys. Addresses with a scheme, IP addresses, names with a port, `localhost` and names of a house (`.local`, `.lan`, `.internal`), and paths that begin at a root, a drive, a home or a folder, or that end like a file, give way to “an address” and “a file”. Not held: a public name without a port (`example.org`), a file's name alone, a folder named without a beginning or an ending (`clients/plan`), the last words of an unquoted folder with spaces in its name, and what else an agent wrote in its own words | `app-reports.property.test.ts`, `app-wrong.test.ts` (property), `app-agents.test.ts` "no address or key of any leaves" |
| Doing it unseen | Each act is written in one transaction with its change, with the phone's name, and stands in Settings › Devices also after the phone was removed | `app-agents.test.ts` |
| Hiding something in a card | What the phone can't show whole, hidden signs, redacted parts, and every field this version doesn't know: Score only | `app-approvals.test.ts` "what the phone can't show whole" |
| Words of another app passed on as the person's own | They come in a field of their own, are kept and given to agents as words of somebody else, call no agent and are no command. A task of them is made only so that it waits for the signed Start under all of its words | `app-shared.test.ts`, `ShareWithScoreTest` |
| Getting a file out of Score by "the newer app" | One folder, one form of name, no name from the phone; a link, a pipe, an empty or too large file is none. Only a linked phone gets it, one at a time. **Who may write into Score's folder can put a false app there:** the app refuses one that somebody else signed, and so does Android | `app-update.test.ts`, `UpdatingTest` |
| Going on after "Remove" | Its connections end at once; the key is looked up for each connection and each request, and once more in every transaction that writes, by one function for all routes | `app-walk.test.ts` (every changing route, the phone removed at each look at the database), `door.test.ts` "removing a phone", `app-removed.test.ts`, `app-stream.test.ts` |
| Leaving something that goes on after "Remove", such as a repeating job made with `/routine` | A message that begins with a command is refused, but for `/model`. The list is written by hand, and a command that isn't on it is refused | `app-commands.test.ts`, `scripts/phone-static.test.mjs` |
| Coming back with a backup, or with a copy of Score's folder | Each change of the phones and of the switch makes a new mark, in the database and in a file outside the folder. When they differ at the start, the door is shut and every phone is gone; Settings says so. `score restore` takes the file away | `door-put-back.test.ts` |
| Reading or writing a chat that the list doesn't show, by its id | One check for the list, reading, writing, Stop, files and the stream: no chat of a board, none of an agent who left, not the room where agents work on a goal. Of that room the phone gets one text, the last answer of the agent who starts, in the chat where the goal was given (decision 256): only once it has ended, and without the blocks for Score | `app-shown.test.ts`, `test/goals/answer.test.ts` |
| Reading other files, or a key in one | A file only by the message that shows it; one that looks like it has a key stays in Score; up, only what this phone brought | `app-tasks-files.test.ts` |
| Changing what agents may read, or reaching a file that is no note | No request takes a right; any other field is refused. The right goes along with a move. A text that comes back is at least as hidden as it was, hidden when that can't be known (the web is milder there, invariant A9-i), and hidden wins at a place that another note takes; a copy names its note (`from`). An app that leaves `from` out, or a person who types the words anew, makes a note as the switch says. A path goes through the web's own check: no `..`, no `.git`, no link out of the folder | `app-notes.property.test.ts` "no request of the phone gives a text to more agents than before", `test/knowledge/hidden-stays.property.test.ts`, `app-notes.test.ts` |
| Writing over what somebody else wrote | Each write names the text that was seen, and that is compared again under the lock of Knowledge, right before the file changes. What it replaces stays as a version of its own | `app-notes.test.ts`, `app-notes-review.test.ts`, `test/knowledge/note-guard.test.ts` |
| Holding up Score with one odd note, or one that spoils every list | All reading of a note takes time by its length; what doesn't fit is left out of a list, alone | `test/knowledge/linear-time.test.ts`, `app-notes-review.test.ts` |
| Hiding something in a note by a change that looks harmless: properties, or a picture out of letters | The new text is read again before it is written; what would be read as properties, or as a picture that nobody brought, is refused. The phone never sees properties, only how many there are | `note-text.property.test.ts` |
| Destroying notes | A note is deleted only when Git has these very bytes, looked up in the commit itself; 30 days it can be brought back on the phone, later on the web | `app-notes.property.test.ts` "deleted only when Git has this text" |
| Taking a memory away, or giving an agent a false one | Correct and forget name one line of this agent's own notes; a key or password is refused as a memory. Each stands in Settings › Devices, without its words | `app-memory.test.ts` |
| Filling the history or the disk by saving | One save a second for a phone, 512 KB for a request, 8 MB for a note | `note-text.property.test.ts` "each phone has one save a second" |
| Sending twice after a lost answer | A key for each thing, kept in the transaction that makes it | `app-chats.test.ts` "sent once", "whatever is sent again" |
| Reading over a shoulder on a locked phone | Details are hidden until the person says otherwise: no words and no name of a chat. With details, the title still names no room: its name goes with the words, which the app shows only on an unlocked phone | `app-stream.test.ts` "an approval is a notification", "with details hidden"; `standing.test.ts` "the title of a message" |
| Answering what was read only in part | A notice whose text was cut says so and carries no answers | `standing.test.ts` "what was cut" |

**What is left.** A task or a message that the phone gave before it was removed goes on, as the person's own. Whoever puts back the folder and the file outside it together, such as a snapshot of the
whole computer, brings removed phones back: remove them again. Whoever unlocks the phone can read chats, write to agents and give tasks, as in the paired browser; the app's own lock is part of the app. The server can't
see whether a key really is in the phone's secure hardware and really asks for the owner: the app promises it. Android's key attestation could prove it later; there is no field for it yet.
The owner's network and Android itself are trusted as far as they are for the browser.

**Knowledge.** Who has the unlocked phone can write into notes that agents read and trust, and so give them false facts or instructions; the note's history shows it and brings the old text back, but an agent may have acted by then. Agents keep their own rights and approvals whatever a note says.
**Forgetting is for good**, and needs only the link, as on the web only the browser. A note is changed first and its line in Settings › Devices is written right after: the file and the database aren't one write, so a crash of the computer between the two leaves a change without a line; the history of the note still has it. A note that agents may not read can be read on the phone, for it is the
person's own. A picture is kept as the phone sends it: taking out where it was made is the app's part. A phone that is removed while the file is being put in place may still finish that one write.

**What waits, told to the pocket.** With `beat` a phone holds its stream with a sign of life only every four minutes; Score hangs up after two beats without one that arrives, and a removed phone's stream ends at once as before. `standing` names ids and kinds, never words. A question's
ready answers go out only when its words do. Shown by `standing.test.ts`.

## On this computer

Score's key is sealed as its other secrets are, known to the redactor, and goes into `node:tls` only. Another program running as the same user could read both, as it could everything of Score. If the
key can't be read any more, the door stays shut until the person starts anew, which removes every phone. Agents, connectors, apps and hooks have no way to Settings › Devices (`door.test.ts` "nobody but a paired browser").

## What the router has to do

Forward one TCP port to this computer, never 8750, 8795 or the web's port. Score listens on IPv4 only, because many routers let IPv6 through without any rule. It doesn't open ports by
itself (no UPnP) and asks nobody whether the port can be reached.
