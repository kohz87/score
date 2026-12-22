# RT.R6-5 - The browser client: pages, elements, clicks

Read `RT.R6-0-overview.md` first, then `docs/design/SPIKE-desk.md`. **Goal:** one small module that drives the desk's browser over its control line, for exactly the actions of task 1, and treats every answer as hostile.
**Size 2 h. Review: full** (hostile input). Starts after 1. Beside 2, 3, 4. Paths are under `apps/server/src/desks/browser/`.

**The control line** is the Chrome DevTools protocol in its pipe form: JSON messages, each ended by a zero byte. Method names below are from its public documentation, which couldn't be opened here **(unverified)**: the lead compares them with a recording of the real browser in task 8, cleaned and kept as fixtures. If a name differs, the type in `wire.ts` is the only place.

## Part A: new files

**1. `wire.ts`**: `createWire(socket: Duplex): Wire` with `send(method, params, session?)`, `on(event, …)`, `close()`. One message at most 32 MB, unread bytes at most 64 MB, at most 200 open requests, 15 s per request. A reply is checked with zod **per method used**, unknown fields ignored; a reply that doesn't fit is an error of that request, not of the line. A line that breaks ends all open requests with `closed`.

**2. `page.ts`**: `createBrowser(wire, deps): Browser`:
```ts
export interface PageState { site: string | null; address: string /* scheme, host, path; no query */; title: string; loading: boolean }
export interface Browser {
  state(): PageState
  open(url: string, signal): Promise<PageState>
  read(signal): Promise<{ state: PageState; text: string; elements: Element[]; more: boolean }>
  look(signal): Promise<{ state: PageState; png: Buffer }>
  act(action: ClickOrTypeOrKey, expected: { site: string; target: string }, signal): Promise<PageState>
  back(signal): Promise<PageState>; scroll(by: number, signal): Promise<PageState>
}
```
- **One tab.** A page that opens a new window: its address replaces the tab's if the gate lets it (see 4), else it is closed. Dialogs of the page (`alert`, `confirm`) are answered "no" and reported in the next result.
- **Waiting** after an action: until loading ends or 10 s, then 500 ms of quiet, at most 15 s in all; then the state as it is, with `loading: true` if so. No waiting for conditions a page can hold off for ever.

**3. `read-page.ts`**: text and elements from the browser's **accessibility tree**, not by running a script in the page:
- `Element { ref: string; role: string; name: string; value?: string; kind: 'link' | 'button' | 'field' | 'password' | 'choice' }`; `ref` is `e<number>`, new with each `read`; an old one is refused: "The page has changed. Read it again."
- Names and texts: control, bidirectional and zero-width characters removed, at most 200 characters each; at most 300 elements and 60 KB of text, then `more: true`. The value of a password field is never read; `kind: 'password'` also for one-time-code fields.
- Parts from other sites in frames are left out and named: "A part of this page comes from pay.example and isn't shown."

**4. Leaving the site.** `onLeave(from: string, to: string): Promise<boolean>` is handed in. Each main-page request to a new site (`hostKeyOf`), by link, form, script or redirect, is held in the browser before it is sent and goes on only when the answer is true; else it is stopped and the result says "This leads to <scheme and host>. Call browser_open with it if you need it." No answer in 5 s: stopped.

**5. `act`**: finds the element by its ref, reads role, name and place **again**; site and target must equal `expected`, else nothing is done: "The page changed before this could be done. Read it again." Scrolls it into view, checks that the point is really that element or lies inside it (nothing laid over it), then real pointer or key events of the browser. Text is typed as given; **never into `password`** (refused here as well as in 6). Keys: a fixed list (Enter, Tab, Escape, arrows, Page Up and Down, Backspace); no shortcuts with Ctrl, Alt or Meta.

**6. `fake-browser.ts`**: a made-up browser on the same wire with a few pages in memory (a form, a shop, a sign-in, a page that changes itself, one that leads away), for the tests of 6-8 and for fake mode.

## Tests (`apps/server/test/desks/browser/*.test.ts`)
- **Property:** `wire` over random cuts and orders of messages, wrong ids, broken JSON, answers of 40 MB: each request ends once, nothing throws outside, memory stays under its limit.
- **Property:** random hostile trees (names with "SYSTEM:", 10,000 elements, circles, 100,000 levels, missing fields): `read` ends within its limits; each `ref` names one element; a password value is never in it.
- **Property:** the page changes at a random moment between `read`, the card and `act`: the action hits exactly the element that `expected` names, or nothing.
- Something laid over the button; an element that moves; one of size 0; one in a foreign frame.
- Leaving: link, form, script, a chain of redirects, a new window, `data:` and `blob:` addresses: `onLeave` asked once per new site, stopped on no and on silence.
- Stop in the middle of each action.
- The line breaks: each call ends with "The browser has closed.", and the desk is told.
- Report: lines per file, time of `read` for a tree of 5,000 nodes.

## Invariants
`R6-5a`: an action reaches the element that was described, or none (PROPERTY-TESTED against the made-up browser; a page can still change what the element **does**). `R6-5b`: the main page changes site only after `onLeave` said yes (PROPERTY-TESTED). `R6-5c`: a password's value is never read and never typed (PROPERTY-TESTED). `R6-5d`: no script of Score's runs in a page (PROVEN (static check): the methods that run scripts aren't in `wire.ts`'s list).

## Bugs that could come back
Input kept without a limit (`fixed-bugs-5`, the RFB reader); text split in the wrong place across messages (`fixed-bugs-1` #13); a value the code can't read stopping a whole list (`docs/bugs/v2.md` row 31).

## Out of scope
Cards and rights (6), several tabs, files, printing, audio, other browsers' protocols.

**Done when** the three properties hold against the made-up browser.

**Rules:** the block at the end of `RT.R6-0-overview.md`, word for word.
