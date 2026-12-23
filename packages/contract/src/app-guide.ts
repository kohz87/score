import { APP_PROMPT_MAX, APP_SCRIPTS_MAX } from './apps.ts'

// What an agent is told about writing an app (RT.U3-4). Here, because the server tells it (RT.U3-5) and the page keeps to it.

/** So many messages of an app in so long a time. */
export const APP_MESSAGES_MAX = 20
export const APP_MESSAGES_WITHIN_MS = 10_000
export const APP_SAVE_EVERY_MS = 2_000

/** Works as it stands: e2e/v2-app-frame.spec.ts saves it as an app and uses it. */
export const APP_EXAMPLE = `<!doctype html>
<title>Notes</title>
<ul id="news"></ul>
<textarea id="note" aria-label="Note"></textarea>
<button id="sum">Sum up</button>
<p id="answer"></p>
<script>
  const at = (id) => document.getElementById(id)
  scoreApp.listen((message) => {
    if (message.type === 'data')
      at('news').replaceChildren(...(message.data?.items ?? []).map((item) => {
        const line = document.createElement('li')
        line.textContent = item
        return line
      }))
    if (message.type === 'state') at('note').value = message.state?.note ?? ''
    if (message.type === 'answer') at('answer').textContent = message.text
    if (message.type === 'refused') at('answer').textContent = message.reason
  })
  at('note').addEventListener('input', () =>
    scoreApp.send({ type: 'save', state: { note: at('note').value } }))
  at('sum').addEventListener('click', () =>
    scoreApp.send({ type: 'ask', id: 'sum', prompt: 'Sum this up: ' + at('note').value }))
  scoreApp.send({ type: 'ready' })
</script>`

export const APP_GUIDE = `An app is one HTML file with its styles and scripts in it.
- It reaches nothing outside: no addresses, no imports, no fonts or pictures but those written into the file as data:.
- Use addEventListener. onclick="…" and other handlers in the markup don't work, nor do eval, alert, forms that are sent, cookies or localStorage.
- At most ${APP_SCRIPTS_MAX} different scripts; one is best.
- It talks to Score with scoreApp, which is there before your first script. First call scoreApp.listen(message => …), then scoreApp.send({ type: 'ready' }).

What it can send:
- { type: 'ready' }: Score sends its data and its state.
- { type: 'save', state }: any JSON of at most 64 KB. Score keeps the last one, at most every ${APP_SAVE_EVERY_MS / 1000} seconds, and gives it back at the next start.
- { type: 'ask', id, prompt }: one question to a model, at most ${APP_PROMPT_MAX} characters, if the person allows it. The answer has the same id.
What it hears:
- { type: 'data', data, at }: its data, again whenever there is new data; data is null while there is none.
- { type: 'state', state }: what it saved last; null at first.
- { type: 'answer', id, text } or { type: 'refused', id, reason }.
Send at most ${APP_MESSAGES_MAX} messages in ${APP_MESSAGES_WITHIN_MS / 1000} seconds. An app that sends anything else is stopped.

Example:
${APP_EXAMPLE}`
