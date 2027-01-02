// What the specs of drawings in a reply let a made-up agent answer (decision 284). All figures are made up.

const parts = [
  ['Rent', 1800, '#8f80ff'],
  ['Food', 600, '#4fb8a5'],
  ['Transport', 200, '#e8b03a'],
  ['Bills', 260, '#e0788a'],
  ['Other', 240, '#6f9fe0'],
] as const
const all = parts.reduce((sum, [, cost]) => sum + cost, 0)
const point = (share: number, radius: number) =>
  [Math.sin(share * 2 * Math.PI), -Math.cos(share * 2 * Math.PI)].map((n) => (130 + n * radius).toFixed(1)).join(' ') // prettier-ignore
let from = 0
const slices = parts
  .map(([name, cost, colour]) => {
    const [start, end] = [from, (from += cost / all)]
    const far = end - start > 0.5 ? 1 : 0
    return `<path data-n="${name}" fill="${colour}" d="M${point(start, 120)}A120 120 0 ${far} 1 ${point(end, 120)}L${point(end, 66)}A66 66 0 ${far} 0 ${point(start, 66)}Z"/>`
  })
  .join('\n')
const svg = (title: string, ink: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 260 260" width="260" height="260">
<title>${title}</title>
${slices}
<text x="130" y="136" text-anchor="middle" font-family="sans-serif" font-size="26" font-weight="700" fill="${ink}" id="sum">$${all}</text>
</svg>`

/** A whole page with its own styles, script and data, made for light and dark. */
export const COSTS_PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Monthly costs</title>
<style>
:root { --ground: #fff; --ink: #14161f }
@media (prefers-color-scheme: dark) { :root { --ground: #1c2127; --ink: #f2f3f5 } }
body { margin: 0; min-height: 100vh; display: flex; flex-wrap: wrap; gap: 8px 48px; align-items: center; justify-content: center; background: var(--ground); color: var(--ink); font: 15px/1.4 system-ui, sans-serif }
svg { width: 230px; height: 230px } path { cursor: pointer }
ul { margin: 0; padding: 0; list-style: none } li { display: flex; gap: 24px; justify-content: space-between; min-width: 190px; padding: 2px 0 }
</style>
</head>
<body>
${svg('Monthly costs', 'currentColor')}
<ul></ul>
<script>
const costs = ${JSON.stringify(Object.fromEntries(parts.map(([name, cost]) => [name, cost])))}
for (const [name, cost] of Object.entries(costs)) {
  const row = document.createElement('li')
  row.append(name, ' $' + cost)
  document.querySelector('ul').append(row)
}
for (const slice of document.querySelectorAll('path'))
  slice.onclick = () => { document.getElementById('sum').textContent = slice.dataset.n }
</script>
</body>
</html>`
export const SAVED_CHART = svg('Saved costs', '#14161f')
export const SAVED_PAGE = COSTS_PAGE.replaceAll('Monthly costs', 'Saved page')
export const ORDER = `flowchart LR
  A[Order arrives] --> B([In stock?])
  B -- yes --> C[Pack it] --> D[Send]
  B -- no --> E[Order more]`
export const fence = (language: string, code: string) => `\`\`\`${language}\n${code}\n\`\`\``
export const WHOLE_REPLY = [
  'Rent is the largest part, at 58% of the total.',
  fence('html', COSTS_PAGE),
  'Here is the way of an order.',
  fence('mermaid', `---\ntitle: How an order goes\n---\n${ORDER}`),
  'This one has a mistake in it.',
  fence('mermaid', 'flowchart LR\n  A --> (('),
  'The chart that I saved:',
  '![Saved costs](chart.svg)',
  'And the page:',
  '![Saved page](page.html)',
  fence('html', '<button class="save">Save</button>'),
  'That was all.',
].join('\n\n')
