# RT.R6-8 - Live checks, for the lead

With the owner present and their OK, in this order; **stop at the first failure** (in check 2 anything that is reached stops R6). At most $2.
Results with times and memory go to `docs/TASKLOG.md`, the result of 2 into row R6-8a and that of 6 into R6-8c of
`docs/invariants/v2-runtime.md`. Not run by the coder. `node scripts/capacity.mjs` first and between the steps.

## 1. The walls (about 20 s)
```bash
cd <the checkout>/apps/server
SCORE_TEST_DESK=1 npx vitest run test/desks/desk-real.test.ts
SCORE_TEST_DESK=1 npx vitest run test/desks/desk-reach-real.test.ts -t 'live check 1'
```
The second takes five walls away, one at a time, and prints the sentence for each. Every one has to fail.

## 2. From inside a desk (about 1 to 3 min)
```bash
SCORE_TEST_DESK_LOCAL_NAME=<a public name whose address is 127.0.0.1> \
  SCORE_TEST_DESK=1 npx vitest run test/desks/desk-reach-real.test.ts -t 'live check 2'
```
It opens a page that says only `the-lead-was-here` on a free port of **every** address of this computer for as long as it runs, and
asks for it, 8740, 8741 and 8790 from inside a desk by every name; then `/etc/passwd`, Chrome's settings, WebRTC's addresses, the network
and the screens the box sees. Without the variable the public name is left out: do it by hand in 4 then. The names are looked up on the
internet, nothing else goes out.

## 3. The control line (about 20 s)
```bash
SCORE_TEST_DESK=1 npx vitest run test/desks/desk-line-real.test.ts
```
Prints where the recording is (`/tmp/desk-line-…/line.jsonl`, made-up pages only). Compare the events with `protocol.ts` and the names marked
"(unverified)"; keep a cleaned part under `apps/server/test/fixtures/`. In the real price list, look that a model's
`modalities.input` holds `image` (`domain/prices/parse.ts`).

## The Score for 4 to 8
A home, vault, journal, folder and port of its own; the running Score is not touched. Keep the paths short: a socket's path may have
about 100 letters.
```bash
cd <the checkout> && pnpm build
export L="$HOME/score-live-r6"; mkdir -p "$L"
export SCORE_MODE=live SCORE_HOME="$L/home" SCORE_VAULT="$L/vault" SCORE_JOURNAL_DIR="$L/journal" \
  SCORE_WORKSPACES="$L/work" SCORE_PORT=8794
pnpm start            # open the pairing link it prints; set a security password in Settings
```
Add a provider with its key and four Score agents `lead`, `builder`, `reviewer`, `designer` on a cheap model that takes pictures. Then in the
browser's console on a page of this Score (the switches come with RT.R6-9):
```js
const send = async (method, url, data) => {
  const r = await fetch(url, { method, body: data && JSON.stringify(data),
    headers: { 'content-type': 'application/json', 'x-score-client': 'web' } })
  console.log(r.status, await r.clone().text())
}
for (const id of ['lead', 'builder', 'reviewer', 'designer']) await send('PATCH', `/api/agents/${id}/profile`, { screen: true })
```

## 4. An agent at work
In the chat of `builder`: "Open <a public page>, tell me what it is about, and look at it once." A card, then the answer; "look" works only if
the model is known to take pictures (Settings, its price row, "This model takes pictures"). Then a form on a public test page of the
lead's: a second card for typing and clicking, "for this job", and no third one. Ask it to open the public name of 2, and the
address of the router or another computer of the network: refused.

## 5. Take over from a phone
Open Screens, `builder`, on the phone (paired); Take over; sign in on the test page with the made-up password `Zq7-made-up-Pw`; give back; ask
the agent what it sees. Then, with the server stopped:
```bash
grep -rlaF 'Zq7-made-up-Pw' "$L/home" "$L/vault" "$L/journal"; echo "ended with $?"      # nothing, and 1
```
The profile under `$L/work/desks/` isn't searched: a page may keep there what it likes. Look through the frames of that time by eye.

## 6. Score dies
With a page open: `kill -9` the process on port 8794 (`ss -ltnp 'sport = :8794'` names it), then within 5 s:
```bash
systemctl --user list-units 'score-*-d-*'; pgrep -af 'Xvnc|remote-debugging-pipe'       # only screens of Hermes agents
```
What still runs has to be gone after the next `pnpm start`. The chat says that the turn was cut off, and the next message starts a new browser.

## 7. Three at once, and idle
Let `lead`, `builder` and `reviewer` open a page, then `designer`: it waits and says so. Ask `lead` to close its browser: `designer` goes on. Memory:
`systemctl --user show 'score-*-d-*' -p Id,MemoryCurrent,MemoryPeak`. After 15 minutes without use they are off. Note it all again after an hour.

## 8. A Hermes agent's screen
On the same Score: the screen of `gem38` shows, can be taken over and given back as before.

## The shared browser (owner's yes of 23 December 2026)
```js
await send('PUT', '/api/settings/shared-browser', { on: true, password: prompt('Security password') })
await send('POST', '/api/shared-browser/take-over', { password: prompt('Security password') })   // opens it; note takeoverId
await send('POST', '/api/shared-browser/hand-back', { takeoverId: prompt('takeoverId') })
await send('POST', '/api/shared-browser/forget', { password: prompt('Security password') })
```
After the last one `$L/work/desks/shared` is gone.

## End
Ctrl+C; write the results down; then delete `~/score-live-r6` and `/tmp/desk-line-*`.
