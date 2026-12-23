# RT.U3-1 - Proof first: scripts that reach nothing

Read `RT.U3-0-overview.md` first, then `apps/server/src/http/page-view.ts` and `e2e/v2-preview-reach.spec.ts`. **Goal:** a page that runs scripts, and a test in a real browser that tries every known way out and gets nowhere. Nothing else of U3 is built before.
**Size 2 h. The lead. Review: full** (security), alone. Needs no other task.

## What a trial showed already (measured 2026-12-23, Chromium 153, loopback only; throwaway scripts, not in the repo)
A control page without protection reached the stand-in in 35 of 38 ways.

| Set-up | What still got out |
|---|---|
| one frame with `allow-scripts` and a strict policy, in Score | WebRTC, 3 ways |
| the same address in a tab of its own | 10 ways: `location`, `<meta>` refresh, navigation API, speculation rules, `blob:`, WebRTC … |
| **two frames** (a page of Score's around, the app in its `srcdoc`) | WebRTC, 3 ways, in Score and in a tab |
| the same with `webrtc 'block'` in the policy | the same 3: **that word does nothing here** |
| two frames, scripts allowed **by hash only**, and each script starting with a guard | **nothing**, of 10 WebRTC tricks |

- Taking `RTCPeerConnection` away in the page isn't enough: a script can make a new `srcdoc` frame that has a fresh one. With hashes, no script runs there that doesn't start with the guard.
- An endless loop in the app left Score's page usable (it answered in 0.7 s, and the frame could be removed).
- **Not shown:** DNS prefetch, preconnect, prerender and manifest. The unprotected page made no trace either, so the trial says nothing about them.

## Part A: new files (`apps/server/src/apps/`)
**1. `page.ts`**, pure: `appPage(html): { page, policy, left: Problem[] }`.
- A small scanner finds `<script>` elements. Inline ones get the guard in front (after a leading `'use strict'`) and their `sha256` goes into the policy. Those with `src`, `type="module"` with imports, `importmap` and `speculationrules` are taken out and named in `left`, as are `on…=` attributes and `javascript:`.
- The guard: `for(const n of Object.getOwnPropertyNames(self))if(/RTC|WebTransport/.test(n))delete self[n];`
- If the scanner and the browser read the page differently, the hash doesn't match and the script doesn't run. The mistake is on the closed side.
- `quiet` and `FIRST` of `page-view.ts` are used as they are.
- Policy of the page around: `default-src 'none'`; `script-src` with the hashes, never `'unsafe-inline'` or `'unsafe-eval'`; `style-src 'unsafe-inline'`; `img-src data: blob:`; `font-src data:`; `media-src data:`; `connect-src`, `frame-src`, `worker-src`, `object-src`, `form-action 'none'`; `frame-ancestors 'self'`; and `sandbox allow-scripts`. The frame inside: `sandbox="allow-scripts"`, nothing else, `allow=""`, no referrer.

**2. `serve.ts`**: `sendApp(request, reply, html)`. Scripts only when `Sec-Fetch-Dest` is `iframe` **and** `Sec-Fetch-Site` is `same-origin`. In every other case, also when the header is missing: `sendPage`, today's page without scripts.

## Part B: edit
`http/web-assets.ts`: `frame-src 'self'` written out in Score's own policy (today it follows from `default-src`), so that a later change of the default can't open it.

## The test (`e2e/v2-app-reach.spec.ts`, with `e2e/v2-app-reach-ways.ts`)
- The stand-in: HTTP, HTTPS, WebSocket, UDP and DNS listeners on 127.0.0.1; every outside name is mapped there in the browser's start options. No packet leaves the computer.
- **Each way runs three times:** in an unprotected control page, in the app inside Score, in the app's address in its own tab. The control must arrive, or the way counts as "not shown" and fails the run until a control is found that arrives.
- The ways: `fetch`, XHR, beacon, WebSocket, EventSource, WebTransport, WebRTC (data channel, STUN name, inside `srcdoc`, after `document.write`, in `about:blank`, by `eval`, `setTimeout` with text, a made script, the same text twice); image, CSS `url()`, `@import`, font, media, `<link>` of each kind (prefetch, preload, **dns-prefetch**, **preconnect**, manifest, icon), speculation rules; `location`, `top`, `parent`, `<meta>` refresh, link clicked by script and by hand, `<a ping>`, form, `window.open`, download, `mailto:` and other programs' addresses, `blob:` and `data:` navigation; worker, shared worker, service worker; import, import map; a frame in a frame of each.
- Not only the network: the app can't read `parent.document`, cookies, storage, or the clipboard; can't go full screen, open a dialog, lock the pointer, ask for camera or place.
- DNS and preconnect are seen at the DNS and TCP listener, not in the browser's log.
- Firefox and WebKit run the same list if Playwright has them on this computer; today only Chromium is there. Not run is written as "not run".

## Invariants
`U3-1a`: no listed way reaches the outside, in Score or in a tab of its own (PROPERTY-TESTED: a list, not a proof; the browser and its version stand beside it). `U3-1b`: outside a frame of Score's no script of an app runs (PROVEN (exhaustive): the header's values). `U3-1c`: every script that runs starts with the guard (PROPERTY-TESTED, random pages).

## Bugs that could come back
NEW JOIN-2: a page sent data out from a tab of its own. Rows `U11-d` and `U11-f` for previews stay as they are, with their tests.

## Out of scope
Messages (4), a list of allowed sites.

**Done when** every way has a control that arrives and none arrives from the app. **If one does and an hour doesn't close it: stop U3 and tell the owner which one.** A new browser version runs this test again in every full check.

**Rules:** the block at the end of `RT.U3-0-overview.md`, word for word.
