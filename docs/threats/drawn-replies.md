# Threats: pages, drawings and diagrams that a reply draws at once

Decision 284. What an agent wrote runs on the person's screen without a press. The agent may have read a web page or a mail that told it what to
write, so every block counts as hostile. This note lists what it could do, what stands against it, and which test shows it. The phone app has walls of its own.

**What has to hold:** nothing that a reply holds can send or load anything, or reach Score, a file or another page (Chrome itself may ask Google about a page's text fields: see "What remains"); none of it stops the person from reading and writing; and nothing that
happens in it moves the chat.

| Attack or accident | What stands against it | Test |
|---|---|---|
| A page sends out what it was given, or loads something | The walls of decision 199, unchanged: an origin of its own, a policy without any address, no WebRTC, no frames, links or forms (`page-view.ts`, `page-guard.ts`) | `e2e/v2-page-scripts.spec.ts`, `e2e/score-drawn.spec.ts` "a page that loops …" counts connections: none |
| It reads Score's page or asks its API | An origin of its own, without cookies | `e2e/v2-page-scripts.spec.ts` "a page gets nothing from Score" |
| A page computes for ever | Pages start one by one and answer a ping every 5 seconds. One that hasn't loaded after 10 seconds, or is silent for 5, is taken away with its code in its place. Chromium keeps closed frames in a process of their own, so writing goes on meanwhile. All of them are in one: they go together and come back without the one that was starting | `page-runs.property.test.ts`, `PageFrame.test.tsx`, `e2e/score-drawn.spec.ts` "a page that loops …" |
| The browser has no such process (Firefox, small builds of Chromium), and the whole tab hangs | The address of the page or drawing that is starting is written down first. When Score is opened again it stays code, with "Drawing" to try it again | `e2e/score-drawn.spec.ts` "where a page can hang the whole tab", `PageFrame.test.tsx` "a drawing that stopped all of Score" |
| It takes the keyboard, and the person's next words go into it | The guard lets no script of the page focus, select, open a dialog, check a form aloud and the like before somebody pressed in it. Only a real press of the mouse, a finger or a pen inside the page counts, never a key. A click that a script makes does nothing but call the page's own handlers. `document.open` does nothing, and `document.write` only while the page loads: they took the guard's ears away. What gets by is given back at once and ends the page, the first time | `e2e/v2-page-calm.spec.ts` and `e2e/score-drawn-walls.spec.ts`, both typing in Chromium and in the installed Chrome; `PageFrame.test.tsx` |
| It scrolls the chat to itself | Scrolling inside it ends at its edge. By its own address (`#there`) the browser scrolls everything around it and takes the keyboard; the guard tells Score, which puts both back and stops the page, the first time | `e2e/score-drawn-walls.spec.ts` "its address", `e2e/v2-page-calm.spec.ts`, `kept-place.property.test.ts` |
| Sound or film | `autoplay 'none'`, and nothing can be loaded; what is in the page itself needs a press in it | `PageFrame.test.tsx` for the attribute; the sound itself isn't tested |
| Many pages in a long chat eat the computer | Only those within 600 pixels of the screen are there; the others are taken away and their space stays | `e2e/score-drawn.spec.ts` "only drawings near the screen are live" |
| A short SVG asks for more shapes than there is memory (`<use>` in `<use>`, masks in masks, marks at every corner, `<!ENTITY>`) | First wall: the shapes are counted from the text, read tag by tag as a browser reads it, in time that grows with the text. Over 200,000 it stays code, and so does one that writes its names in a way that hides them (`&#35;`, `%61`, `\23`), has the same id twice, or holds another SVG in a `data:` address. Web, server and phone have one list of examples | `drawn-blocks.property.test.ts`, `test/fixtures/phone/heavy-svg.json`, `reply-picture.test.ts` |
| One that no count foresees (a filter that is dear to paint) | Second wall: every SVG, and what Mermaid makes, is painted in a closed page of its own (`drawing-frame.ts`), which starts, answers and is stopped like any page. Painted as `<img>` in Score's own page such a drawing stopped Score for 15 seconds and more; in the closed page Score's longest stop was 71 ms | `e2e/score-drawn-walls.spec.ts` "a drawing that takes for ever", in both browsers |
| A drawing runs a script or loads something | In its closed page it is a picture only (`<img>`), where browsers run and fetch nothing; the page's policy allows one script by its hash and no address | `drawing-frame.test.ts`, `DrawnBlock.test.tsx` |
| A diagram attacks Mermaid, a large program of others | It runs in a worker of a closed page with one script by its hash, no address and nothing of Score's. `securityLevel: 'strict'`, no links, at most 20,000 signs, 500 lines and 1,000 boxes; after 10 seconds the worker ends. The text of a diagram can't change these | `diagram-frame.test.ts` |
| What comes back from there is no drawing | Only an `<svg` of up to 2 MB with a size and not too heavy is taken, and only as a picture, so a click or a link in it does nothing | `diagrams.test.ts`, `diagram-frame.test.ts` "whatever a diagram holds" |
| A diagram's picture names an address (`A@{ img: "http://…" }`), and the saved file asks it when it is opened | A picture that names anything but a place in itself (`#…`) or a PNG, JPEG, GIF, WebP, AVIF or font in itself is refused: the code stays, with the reason. Mermaid makes no links here (`linkSchemes: []`): the words of a `click` line stay words | `diagrams.test.ts`, `diagram-frame.test.ts`, `drawn-blocks.property.test.ts` |
| One page sends words to the frame of the diagrams, so that it stops listening | The frame stops listening only after a message from Score's own window with a port | `diagram-frame.test.ts`, `drawing-frame.test.ts` |
| A reply names a file that isn't its to show | The rules of decision 273: the folder of that turn, no hidden or protected place, no link that leads out. A page goes out only within the walls, a drawing only as a dead picture | `reply-picture.test.ts` |
| The phone asks for other files | It gets numbers with the text and asks by the number; no name or path ever comes from a phone | `app-drawn.test.ts` |
| A page or its title looks like a question of Score, such as an approval | "Page by …", "Drawing by …" or "Diagram by …" with the agent's name stands before every title, in Score's own words and always to be seen; "From a reply" where the agent isn't known. Signs that turn the direction of writing stay in the title. A page can send nothing anywhere | `DrawnBlock.test.tsx` "whose it is stands before a title" |
| A page needs scripts from other files and would be an empty white box | It shows its code and why; "Drawing" draws it all the same. A missing font or style doesn't count | `drawn-blocks.property.test.ts`, `DrawnBlock.test.tsx`, `NamedPage.test.tsx` |
| A phone that is gone keeps one of the four places for pictures | It is counted only while its connection is open | `app-drawn.test.ts` |

## What remains

- **Memory has no limit.** A page that fills memory slowly and goes on answering isn't stopped. Chromium ends such a process by itself at some gigabytes, and the chat
  lives on; a browser without a process of its own may lose the tab.
- **A page can keep one processor busy** and still answer the ping. It ends when it is scrolled away or "Code" is pressed.
- **In a browser without a process of its own a page that hangs takes the tab once.** In Chrome and Edge on a computer with little memory this may happen too.
- **For one picture of the screen the chat can be seen to jump** when a page scrolls by its own address, once: it is stopped then.
- **A key that is typed in the few milliseconds** between the taking of the keyboard and its return can go into the page. In the tests, which type a letter every 45 ms, none did.
- After a press in a page it may focus and scroll in the usual ways: it is the person's then. What scrolls the chat is no longer undone.
- A page can add steps to the browser's Back button by changing its own address. Back then seems to do nothing.
- **Chrome itself may ask Google's autofill service about the text fields of a page**, as on every website: its version and short hashes of the names of the fields go there, no typed words and
  no cookies. No page can be kept from this by Score. It can be switched off in Chrome's autofill settings; that this ends it wasn't tested.
- **An SVG of an agent that is saved with "Save to Files" is saved as it was written.** In the chat it loads nothing, but one that names an address on the internet may ask it when another program opens the
  file. Only diagrams are refused for this, because there nobody wrote a whole drawing.
- **In a browser without a process of its own a drawing that gets past the count takes the tab once**, like a page; after that it is code.
