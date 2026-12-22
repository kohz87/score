# RT.R5-7 - Live check, for the lead

With the owner's OK. A cheap model, at most $1. Write results with times to `docs/TASKLOG.md`. Not run by the coder.

## Start
A home, vault, journal and port of its own; the running Score is not touched.

```bash
cd <the checkout> && pnpm build
export L="$HOME/score-live-r5"; mkdir -p "$L"
export SCORE_MODE=live SCORE_HOME="$L/home" SCORE_VAULT="$L/vault" SCORE_JOURNAL_DIR="$L/journal" \
  SCORE_WORKSPACES="$L/work" SCORE_PORT=8794
pnpm start            # open the pairing link it prints
```
Add a model provider with its key, and two Score agents, `builder` and `reviewer`, on the cheap model, with the tools
of Score turned on. Then, in the browser's console on a page of this Score:

```js
const post = async (url, data) => {
  const r = await fetch(url, { method: 'POST', body: JSON.stringify(data),
    headers: { 'content-type': 'application/json', 'x-score-client': 'web' } })
  console.log(r.status, await r.clone().text()); return r.json()
}
const get = async (url) => (await fetch(url)).json()
const task = async (id) => { const t = await get(`/api/tasks/${id}`); console.log(t.hermesStatus, t.note, t.runIds) }
```

## 1. A repeating job
```js
await post('/api/agents/builder/routines', { title: 'Live five', prompt: 'Say the time in one line.',
  schedule: '*/5 * * * *', timezone: 'UTC' })
```
Close the browser for 11 minutes. Open it: two replies in the chat of `builder`. Just after a run, stop the server (Ctrl+C),
wait past one full time of the schedule, start it again with the same variables, and look before the next time:
```js
(await get('/api/routines')).items.find((job) => job.title === 'Live five')
```
Expect the time noted as missed, and no reply made up for it. Turn the job off on the Scheduled page.

## 2. Three tasks, two agents
```js
const a = await post('/api/tasks', { title: 'Name three fruits', assignee: 'builder' })
const b = await post('/api/tasks', { title: 'Sort them by name', assignee: 'reviewer', dependsOn: [a.id] })
const c = await post('/api/tasks', { title: 'Write one line about the first', assignee: 'builder', dependsOn: [b.id] })
for (const { id } of [c, b, a]) await post(`/api/tasks/${id}/actions`, { action: 'start' })
```
Each ends in `review`: `await task(a.id)`, then `await post(`/api/tasks/${a.id}/actions`, { action: 'complete' })`; the
next one begins only then. Same for `b` and `c`.

## 3. A task for a Hermes agent
Put the ID of the Hermes test agent in `h`. Count its cards on the Hermes board through Score's own list before and after:
```js
const h = 'gem38'
const cards = async () => Object.values((await get('/api/tasks')).columns).flat()
  .filter((t) => t.assignee === h && !t.id.startsWith('st_')).length
const before = await cards()
const d = await post('/api/tasks', { title: 'Say hello in one line', assignee: h, start: 'now' })
```
Expect an ID that begins with `st_`, the reply in its chat, `task(d.id)` at `review`, and `await cards() === before`.

## 4. The same with its gateway stopped
`hermes -p gem38 gateway stop`, then:
```js
const e = await post('/api/tasks', { title: 'Say hello again', assignee: h, start: 'now' })
await task(e.id)
```
Expect `blocked` with a sentence. Then `hermes -p gem38 gateway start`.

## End
Ctrl+C; note the cost shown on Reports; delete `~/score-live-r5` once the results are written down.
