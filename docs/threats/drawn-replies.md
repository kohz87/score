# Threats: pages, drawings and diagrams that a reply draws at once

Decision 284. What an agent wrote runs on the person's screen without a press. The agent may have read a web page or a mail that told it what to
write, so every block counts as hostile. This note lists what it could do, what stands against it, and which test shows it. The phone app has walls of its own.

**What has to hold:** nothing in a reply reaches the internet, Score, a file or another page; none of it stops the person from reading and writing; and nothing that
happens in it moves the chat.

| Attack or accident | What stands against it | Test |
|---|---|---|
| A page sends out what it was given, or loads something | The walls of decision 199, unchanged: an origin of its own, a policy without any address, no WebRTC, no frames, links or forms (`page-view.ts`, `page-guard.ts`) | `e2e/v2-page-scripts.spec.ts`, `e2e/score-drawn.spec.ts` "a page that loops …" counts connections: none |
| It reads Score's page or asks its API | An origin of its own, without cookies | `e2e/v2-page-scripts.spec.ts` "a page gets nothing from Score" |
| A page computes for ever | Pages start one by one and answer a ping every 5 seconds. One that hasn't loaded after 10 seconds, or is silent for 5, is taken away with its code in its place. Chromium keeps closed frames in a process of their own, so writing goes on meanwhile. All of them are in one: they go together and come back without the one that was starting | `page-runs.property.test.ts`, `PageFrame.test.tsx`, `e2e/score-drawn.spec.ts` "a page that loops …" |
| The browser has no such process (Firefox, small builds of Chromium), and the whole tab hangs | The address of the page that is starting is written down first. When Score is opened again that page stays code, with "Drawing" to try it again | `e2e/score-drawn.spec.ts` "where a page can hang the whole tab" |
| It takes the keyboard, and the person's next words go into it | The guard lets no script of the page focus, select, open a dialog and the like before somebody pressed in it. What gets by (a link clicked by a script) is given back at once; the fourth time the page is stopped. A mouse that rests over it isn't a press | `e2e/v2-page-calm.spec.ts` with 15 ways, `PageFrame.test.tsx` |
| It scrolls the chat to itself | Scrolling inside it ends at its edge. By its own address (`#there`) the browser scrolls everything around it; the guard tells Score, which puts the chat back and stops the page at the fourth time | `e2e/v2-page-calm.spec.ts`, `kept-place.property.test.ts`, `e2e/score-drawn.spec.ts` "scrolls by its address" |
| Sound or film | `autoplay 'none'`, and nothing can be loaded; what is in the page itself needs a press in it | `PageFrame.test.tsx` for the attribute; the sound itself isn't tested |
| Many pages in a long chat eat the computer | Only those within 600 pixels of the screen are there; the others are taken away and their space stays | `e2e/score-drawn.spec.ts` "only drawings near the screen are live" |
| An SVG of thirty lines asks for more shapes than there is memory (`<use>` in `<use>`, `<!ENTITY>`) | They are counted from the text first, in time that grows with the text; over 200,000 it stays code | `drawn-blocks.property.test.ts` |
| A drawing runs a script or loads something | It is shown as a picture only (`<img>`), where browsers run and fetch nothing | `DrawnBlock.test.tsx`, `e2e/score-drawn.spec.ts` |
| A diagram attacks Mermaid, a large program of others | It runs in a worker of a closed page with one script by its hash, no address and nothing of Score's. `securityLevel: 'strict'`, no links, at most 20,000 signs, 500 lines and 1,000 boxes; after 10 seconds the worker ends. The text of a diagram can't change these | `diagram-frame.test.ts` |
| What comes back from there is no drawing | Only an `<svg` of up to 2 MB with a size and not too heavy is taken, and only as a picture, so a click or a link in it does nothing | `diagrams.test.ts`, `diagram-frame.test.ts` "whatever a diagram holds" |
| A reply names a file that isn't its to show | The rules of decision 273: the folder of that turn, no hidden or protected place, no link that leads out. A page goes out only within the walls, a drawing only as a dead picture | `reply-picture.test.ts` |
| The phone asks for other files | It gets numbers with the text and asks by the number; no name or path ever comes from a phone | `app-drawn.test.ts` |
| A page looks like Score and asks for a password | It can send nothing anywhere, stands in a frame under its title and a row of Score's, and is never larger than its space | by the walls above |

## What remains

- **Memory has no limit.** A page that fills memory slowly and goes on answering isn't stopped. Chromium ends such a process by itself at some gigabytes, and the chat
  lives on; a browser without a process of its own may lose the tab.
- **A page can keep one processor busy** and still answer the ping. It ends when it is scrolled away or "Code" is pressed.
- **In a browser without a process of its own a page that hangs takes the tab once.** In Chrome and Edge on a computer with little memory this may happen too.
- **For one picture of the screen the chat can be seen to jump** when a page scrolls by its own address, up to four times.
- **A link clicked by a script of the page can take one key** that is typed in that very moment.
- After a press in a page it may focus and scroll in the usual ways: it is the person's then. What scrolls the chat is no longer undone.
- A page can add steps to the browser's Back button by changing its own address. Back then seems to do nothing.
