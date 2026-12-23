import type { SampleFile } from './sample-files.ts'

// Two finished pages as an agent hands them over (RT.U1-17): one that its scripts draw, one without any. Made-up figures; the
// totals are added up by the page, so they can't disagree with its table.

const COSTS = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Costs of last week</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; padding: 20px; font: 14px/1.45 system-ui, sans-serif; color: #1d1f24; background: #f6f7f9; }
  h1 { margin: 0; font-size: 20px; }
  .sub { color: #5f646d; font-size: 12px; }
  .figures { display: grid; grid-template-columns: repeat(auto-fit, minmax(130px, 1fr)); gap: 10px; margin: 14px 0; }
  .figures div, .card { background: #fff; border: 1px solid #e3e5ea; border-radius: 10px; padding: 10px 12px; }
  .figures b { display: block; font-size: 22px; font-variant-numeric: tabular-nums; }
  .top { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; }
  .top h2 { margin: 0; font-size: 14px; }
  .views { display: flex; padding: 2px; border-radius: 99px; background: #eceef2; }
  .views button { border: 0; border-radius: 99px; padding: 5px 12px; background: none; color: #5f646d; font: inherit; font-size: 13px; cursor: pointer; }
  .views button[aria-pressed="true"] { background: #1d1f24; color: #fff; }
  .bars { display: flex; align-items: flex-end; gap: 8px; height: 170px; margin-top: 14px; border-bottom: 1px solid #c9ccd3; }
  .bars div { flex: 1; min-width: 0; position: relative; border-radius: 4px 4px 0 0; background: #a9c2f2; }
  .bars div.most { background: #2f6fe0; }
  .bars span { position: absolute; left: 0; right: 0; bottom: calc(100% + 2px); text-align: center; font-size: 11px; font-variant-numeric: tabular-nums; }
  .names { display: flex; gap: 8px; }
  .names span { flex: 1; min-width: 0; padding-top: 4px; text-align: center; font-size: 11px; color: #5f646d; overflow: hidden; text-overflow: ellipsis; }
  table { width: 100%; margin-top: 14px; border-collapse: collapse; font-variant-numeric: tabular-nums; }
  th, td { padding: 6px 4px; border-top: 1px solid #e3e5ea; text-align: right; }
  th:first-child, td:first-child { text-align: left; }
  th { color: #5f646d; font-size: 12px; font-weight: 500; }
</style>
</head>
<body>
<h1>Costs of last week</h1>
<div class="sub">15 to 21 December · made-up figures</div>
<div class="figures">
  <div>Spent<b id="spent"></b><span class="sub" id="jobs"></span></div>
  <div><span id="most-of"></span><b id="most"></b><span class="sub" id="most-cost"></span></div>
  <div>Cost of a job<b id="each"></b><span class="sub">on average</span></div>
</div>
<div class="card">
  <div class="top">
    <h2 id="title"></h2>
    <div class="views">
      <button type="button" data-view="day">By day</button>
      <button type="button" data-view="agent">By agent</button>
    </div>
  </div>
  <div class="bars" id="bars" role="img"></div>
  <div class="names" id="names" aria-hidden="true"></div>
  <table>
    <thead><tr><th id="what"></th><th>Jobs</th><th>Cost</th><th>Share</th></tr></thead>
    <tbody id="rows"></tbody>
  </table>
</div>
<script>
  const views = {
    day: { title: 'Cost by day', what: 'Day', most: 'Dearest day', rows: [
      ['Mon', 4, 5.3], ['Tue', 3, 4.1], ['Wed', 5, 8.4], ['Thu', 3, 4.7], ['Fri', 4, 6.1], ['Sat', 1, 1.8], ['Sun', 1, 2.5],
    ] },
    agent: { title: 'Cost by agent', what: 'Agent', most: 'Dearest agent', rows: [
      ['lead', 4, 5.6], ['builder', 9, 14.2], ['reviewer', 5, 7.9], ['designer', 3, 5.2],
    ] },
  }
  const at = (id) => document.getElementById(id)
  const money = (value) => '$' + value.toFixed(2)
  const sum = (rows, column) => rows.reduce((total, row) => total + row[column], 0)
  const cell = (text) => Object.assign(document.createElement('td'), { textContent: text })

  function show(name) {
    const { title, what, most, rows } = views[name]
    const spent = sum(rows, 2)
    const top = rows.reduce((best, row) => (row[2] > best[2] ? row : best))
    at('spent').textContent = money(spent)
    at('jobs').textContent = sum(rows, 1) + ' jobs'
    at('each').textContent = money(spent / sum(rows, 1))
    at('most-of').textContent = most
    at('most').textContent = top[0]
    at('most-cost').textContent = money(top[2])
    at('title').textContent = title
    at('what').textContent = what
    at('bars').setAttribute('aria-label', title + '; the table below has the figures')
    at('bars').replaceChildren(...rows.map((row) => {
      const bar = document.createElement('div')
      bar.className = row === top ? 'most' : ''
      bar.style.height = (row[2] / top[2]) * 88 + '%'
      bar.innerHTML = '<span>' + money(row[2]) + '</span>'
      return bar
    }))
    at('names').replaceChildren(...rows.map((row) => Object.assign(document.createElement('span'), { textContent: row[0] })))
    at('rows').replaceChildren(...rows.map((row) => {
      const line = document.createElement('tr')
      line.append(cell(row[0]), cell(row[1]), cell(money(row[2])), cell(Math.round((row[2] / spent) * 100) + '%'))
      return line
    }))
    for (const button of document.querySelectorAll('[data-view]'))
      button.setAttribute('aria-pressed', String(button.dataset.view === name))
  }
  for (const button of document.querySelectorAll('[data-view]'))
    button.addEventListener('click', () => show(button.dataset.view))
  show('day')
</script>
</body>
</html>
`

const NOTES = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Release notes 2.4</title>
<style>
  body { margin: 0; padding: 24px 26px; font: 15px/1.6 Georgia, serif; color: #1d1f24; background: #fbfaf7; }
  h1, h2, .sub { font-family: system-ui, sans-serif; }
  h1 { margin: 0 0 4px; font-size: 24px; }
  h2 { margin: 18px 0 4px; font-size: 15px; }
  .sub { color: #5f646d; font-size: 12px; }
</style>
</head>
<body>
<h1>Release notes 2.4</h1>
<div class="sub">Draft by builder, read by reviewer</div>
<h2>What is new</h2>
<p>Rooms load faster. The live screen now works on phones. Usage shows the cost of each model.</p>
<h2>Coming from 2.3</h2>
<ol><li>Back up the data folder.</li><li>Install 2.4.</li><li>Start it again.</li></ol>
</body>
</html>
`

const page = (name: string, html: string): SampleFile => ({
  name,
  bytes: Buffer.from(html, 'utf8'),
  upload: 'text/html',
})
export const COSTS_PAGE = page('costs-last-week.html', COSTS)
export const NOTES_PAGE = page('release-notes-2.4.html', NOTES)
