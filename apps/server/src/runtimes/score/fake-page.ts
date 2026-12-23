/** What fake mode answers to `[fake:page]` (RT.U1-21): a page that its script draws, typed into the chat. Made-up places. */
export const FAKE_PAGE = `Here is a first page for the harbour walk.

\`\`\`html
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Harbour walk</title>
<style>
  body { margin: 0; padding: 24px; font: 15px/1.5 system-ui, sans-serif; color: #1d1f24; background: #f6f7f9; }
  h1 { margin: 0 0 4px; font-size: 24px; }
  p { margin: 0 0 16px; color: #5f646d; }
  ol { margin: 0; padding: 0; list-style: none; display: grid; gap: 10px; }
  li { padding: 12px 14px; border-radius: 12px; background: #fff; border: 1px solid #e3e5ea; }
  b { float: right; font-variant-numeric: tabular-nums; }
</style>
</head>
<body>
<h1>Harbour walk</h1>
<p id="sum"></p>
<ol id="stops"></ol>
<script>
  const stops = [['Old lighthouse', 12], ['Fish market', 25], ['Rope works', 18], ['Boat houses', 20]]
  document.getElementById('sum').textContent =
    stops.length + ' stops, ' + stops.reduce((all, [, minutes]) => all + minutes, 0) + ' minutes'
  document.getElementById('stops').append(...stops.map(([name, minutes]) => {
    const row = document.createElement('li')
    const time = document.createElement('b')
    time.textContent = minutes + ' min'
    row.append(time, name)
    return row
  }))
</script>
</body>
</html>
\`\`\`

Tell me what to change.`

/** 84 lines of code between two sentences: long enough to fold in the chat (RT.U1-25). */
export const FAKE_CODE = [
  'Here is the list of stops.',
  '',
  '```ts',
  "import { minutes } from './time.ts'",
  '',
  'export const stops = [',
  ...Array.from(
    { length: 78 },
    (_, i) => `  { name: 'Stop ${i + 1}', walk: minutes(${5 + ((i * 7) % 12)}) },`,
  ),
  ']',
  "export const title = 'Harbour walk'",
  'export const last = stops.at(-1)',
  '```',
  '',
  'Each stop has its name and the minutes to the next one.',
].join('\n')
