import type { AppJson } from '@score/contract'

// Two apps as an agent would write them by the guide (RT.U3-8): a timer that keeps its state, and a dashboard that shows its data
// and asks a model. The samples of fake mode are made of them, and `[fake:timer]` and `[fake:dashboard]` type them into a chat.
// They look as in the prototype; made-up figures.

const page = (title: string, style: string, body: string, script: string) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>
  * { box-sizing: border-box; }
${style}
</style>
</head>
<body>
${body}
<script>
  const at = (id) => document.getElementById(id)
  const made = (tag, text, name) => Object.assign(document.createElement(tag), { textContent: text, className: name ?? '' })
${script}
  scoreApp.send({ type: 'ready' })
</script>
</body>
</html>
`

export const TIMER_PAGE = page(
  'Stand-up timer',
  `  body { margin: 0; min-height: 100vh; padding: 28px 20px; font: 14px/1.5 system-ui, sans-serif; text-align: center; color: #3b2412; background: #fff4e8; }
  h1 { margin: 0; font-size: 16px; }
  #left { margin: 14px 0 4px; font-size: 64px; font-weight: 700; line-height: 1; font-variant-numeric: tabular-nums; }
  #left.over { color: #b3261e; }
  #who { font-size: 18px; font-weight: 600; }
  .buttons { display: flex; flex-wrap: wrap; justify-content: center; gap: 8px; margin: 14px 0 24px; }
  button { min-height: 40px; padding: 6px 18px; border: 0; border-radius: 99px; color: #fff4e8; background: #3b2412; font: inherit; cursor: pointer; }
  button.light { color: #3b2412; background: #f6dfc6; }
  .settings { display: grid; gap: 10px; max-width: 420px; margin: 0 auto; text-align: left; }
  label { display: grid; gap: 4px; font-size: 13px; }
  input { min-height: 40px; width: 100%; padding: 6px 12px; border: 1px solid #a98562; border-radius: 10px; color: inherit; background: #fff; font: inherit; }`,
  `<h1>Stand-up timer</h1>
<div id="left" role="timer">01:30</div>
<div id="who">builder</div>
<div id="next">Next: reviewer · designer</div>
<div class="buttons">
  <button type="button" id="go">Start</button>
  <button type="button" id="skip">Skip</button>
  <button type="button" id="again" class="light">Start over</button>
</div>
<div class="settings">
  <label>Who speaks, in this order <input id="names" value="builder, reviewer, designer"></label>
  <label>Seconds for each <input id="seconds" type="number" min="10" max="900" step="10" value="90"></label>
</div>`,
  `  // Running, it keeps the moment its time ends, so closing the app doesn't stop the clock.
  let now = { names: ['builder', 'reviewer', 'designer'], seconds: 90, turn: 0, left: 90, until: null }
  const left = () => (now.until === null ? now.left : Math.ceil((now.until - Date.now()) / 1000))
  const clock = (all) => {
    const some = Math.abs(all)
    return (all < 0 ? '+' : '') + String(Math.floor(some / 60)).padStart(2, '0') + ':' + String(some % 60).padStart(2, '0')
  }

  function show() {
    const { names, turn, until } = now
    at('left').textContent = clock(left())
    at('left').className = left() < 0 ? 'over' : ''
    at('who').textContent = names[turn] ?? 'Everybody spoke'
    at('next').textContent = names.length > turn + 1 ? 'Next: ' + names.slice(turn + 1).join(' · ') : 'Nobody after that'
    at('go').textContent = until === null ? 'Start' : 'Pause'
    at('go').disabled = at('skip').disabled = turn >= names.length
  }
  function change(more) {
    now = { ...now, ...more }
    show()
    scoreApp.send({ type: 'save', state: now })
  }

  at('go').addEventListener('click', () =>
    change(now.until === null ? { until: Date.now() + now.left * 1000 } : { left: left(), until: null }))
  at('skip').addEventListener('click', () => {
    const turn = now.turn + 1
    const runs = now.until !== null && turn < now.names.length
    change({ turn, left: now.seconds, until: runs ? Date.now() + now.seconds * 1000 : null })
  })
  at('again').addEventListener('click', () => change({ turn: 0, left: now.seconds, until: null }))
  at('names').addEventListener('change', () => {
    const names = at('names').value.split(',').map((name) => name.trim()).filter(Boolean)
    change({ names, turn: 0, left: now.seconds, until: null })
  })
  at('seconds').addEventListener('change', () => {
    const seconds = Math.min(900, Math.max(10, Math.round(Number(at('seconds').value)) || 90))
    at('seconds').value = seconds
    change({ seconds, left: seconds, until: null })
  })
  setInterval(show, 250)
  scoreApp.listen((message) => {
    if (message.type !== 'state') return
    now = { ...now, ...message.state }
    at('names').value = now.names.join(', ')
    at('seconds').value = now.seconds
    show()
  })
  show()`,
)

/** How the question of the dashboard begins; the made-up model reads the figures after it (`fake-app-words.ts`). */
export const COSTS_QUESTION = 'The costs of a team by day, as JSON: '

const COSTS_STYLE = `  body { margin: 0; padding: 20px; font: 14px/1.45 system-ui, sans-serif; color: #1d1f24; background: #f6f7f9; }
  h1 { margin: 0; font-size: 20px; }
  h2 { margin: 0; font-size: 14px; }
  .sub { color: #5f646d; font-size: 12px; }
  .figures { display: grid; grid-template-columns: repeat(auto-fit, minmax(130px, 1fr)); gap: 10px; margin: 14px 0; }
  .figures div, .card { padding: 10px 12px; border: 1px solid #e3e5ea; border-radius: 10px; background: #fff; }
  .figures b { display: block; font-size: 22px; font-variant-numeric: tabular-nums; }
  .card { margin-bottom: 10px; }
  .bars { display: flex; gap: 8px; height: 190px; margin-top: 8px; }
  .bars div { display: flex; flex: 1; flex-direction: column; justify-content: flex-end; min-width: 0; text-align: center; font-size: 11px; font-variant-numeric: tabular-nums; }
  .bars i { display: block; border-radius: 4px 4px 0 0; background: #a9c2f2; }
  .bars .most i { background: #2f6fe0; }
  .bars .name { padding-top: 4px; border-top: 1px solid #c9ccd3; color: #5f646d; }
  form, .ask { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 8px; }
  input { flex: 1; min-width: 160px; min-height: 40px; padding: 6px 12px; border: 1px solid #858b96; border-radius: 10px; font: inherit; }
  button { min-height: 40px; padding: 6px 16px; border: 0; border-radius: 99px; color: #fff; background: #1d1f24; font: inherit; cursor: pointer; }
  button:disabled { opacity: .55; cursor: default; }
  #answer { margin: 8px 0 0; overflow-wrap: anywhere; white-space: pre-wrap; }
  #answer:empty { display: none; }`

const ASK_CARD = `<div class="card">
  <h2>Ask about this week</h2>
  <div class="ask">
    <input id="question" aria-label="Your question" value="Which day was the dearest?">
    <button type="button" id="ask">Ask</button>
  </div>
  <p id="answer" aria-live="polite"></p>
</div>`
const ASK_SCRIPT = `
  let asked = 0
  at('ask').addEventListener('click', () => {
    at('ask').disabled = true
    at('answer').textContent = 'Asking…'
    const prompt = '${COSTS_QUESTION}' + JSON.stringify(shown.days) + '\\nAnswer in one or two sentences: ' + at('question').value
    scoreApp.send({ type: 'ask', id: 'q' + ++asked, prompt })
  })`
const ASK_HEARD = `
    if ((message.type === 'answer' || message.type === 'refused') && message.id === 'q' + asked) {
      at('answer').textContent = message.text ?? message.reason
      at('ask').disabled = false
    }`

const BEFORE_SCRIPT = `
    const before = days.reduce((all, day) => all + (day.before ?? 0), 0)
    const more = Math.round((spent / before - 1) * 100)
    at('before').textContent = before ? (more < 0 ? '' : '+') + more + '%' : '—'`

/** Each version as the agent would have made it: `asks` came second, `before` waits. */
const costs = ({ asks, before }: { asks: boolean; before: boolean }) =>
  page(
    'Cost dashboard',
    COSTS_STYLE,
    `<h1>Cost dashboard</h1>
<div class="sub" id="week">No figures yet</div>
<div class="figures">
  <div>Spent<b id="spent">—</b><span class="sub" id="jobs"></span></div>
  <div>Cost of a job<b id="each">—</b><span class="sub">on average</span></div>
  <div>Dearest day<b id="most">—</b><span class="sub" id="most-cost"></span></div>${
    before
      ? '\n  <div>Against the week before<b id="before">—</b><span class="sub">in all</span></div>'
      : ''
  }
</div>
<div class="card">
  <h2>Cost by day</h2>
  <div class="bars" id="bars"></div>
</div>${asks ? `\n${ASK_CARD}` : ''}`,
    `  let shown = { week: '', days: [] }
  const money = (value) => '$' + value.toFixed(2)

  function show() {
    const { week, days } = shown
    if (days.length === 0) return
    const spent = days.reduce((all, day) => all + day.cost, 0)
    const jobs = days.reduce((all, day) => all + day.jobs, 0)
    const top = days.reduce((best, day) => (day.cost > best.cost ? day : best))
    at('week').textContent = week + ' · made-up figures'
    at('spent').textContent = money(spent)
    at('jobs').textContent = jobs + ' jobs'
    at('each').textContent = jobs ? money(spent / jobs) : '—'
    at('most').textContent = top.day
    at('most-cost').textContent = money(top.cost)${before ? BEFORE_SCRIPT : ''}
    at('bars').replaceChildren(...days.map((day) => {
      const column = made('div', '', day === top ? 'most' : '')
      const bar = made('i', '')
      bar.style.height = (top.cost ? day.cost / top.cost : 0) * 140 + 'px'
      column.append(made('span', money(day.cost)), bar, made('span', day.day, 'name'))
      return column
    }))
  }
${asks ? ASK_SCRIPT : ''}
  scoreApp.listen((message) => {
    if (message.type === 'data' && message.data) {
      shown = message.data
      show()
    }${asks ? ASK_HEARD : ''}
  })`,
  )

export const COSTS_PAGES = [
  { note: '', html: costs({ asks: false, before: false }) },
  { note: 'Ask a question about the week', html: costs({ asks: true, before: false }) },
  { note: 'Shows how it compares with the week before', html: costs({ asks: true, before: true }) },
] as const

const DAYS = [
  ['Mon', 4, 5.3, 4.4],
  ['Tue', 3, 4.1, 5.2],
  ['Wed', 5, 8.4, 6.1],
  ['Thu', 3, 4.7, 4.9],
  ['Fri', 4, 6.1, 5.0],
  ['Sat', 1, 1.8, 0.9],
  ['Sun', 1, 2.5, 1.7],
] as const
export const COSTS_DATA: AppJson = {
  week: '15 to 21 December',
  days: DAYS.map(([day, jobs, cost, before]) => ({ day, jobs, cost, before })),
}
