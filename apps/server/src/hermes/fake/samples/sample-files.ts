import { crc32, deflateSync } from 'node:zlib'
import { CODE_TS } from './sample-code.ts'

// The files of the rendering samples (RT.U1-11), made here so no binary sits in the repository.

export interface SampleFile {
  name: string
  bytes: Buffer
  /** Uploads take these; the media store refuses other kinds, which agents then only have in their folder. */
  upload?: string
}

const HTML_PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Jobs this week</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; padding: 24px; font: 15px/1.5 system-ui, sans-serif; color: #1d1f24; background: #f6f7f9; }
  h1 { margin: 0 0 4px; font-size: 22px; }
  .bars { display: flex; align-items: flex-end; gap: 10px; height: 180px; margin: 20px 0; }
  .bars div { flex: 1; border-radius: 6px 6px 0 0; background: #a9c2f2; }
  .bars div.top { background: #2f6fe0; }
  button { font: inherit; padding: 8px 16px; border: 0; border-radius: 99px; color: #fff; background: #1d1f24; }
</style>
</head>
<body>
<h1>Jobs this week</h1>
<p id="line">21 jobs, made-up figures.</p>
<div class="bars" id="bars"></div>
<button type="button" id="more">Count one more</button>
<script>
  let jobs = 21
  for (const height of [62, 48, 100, 55, 71, 18, 26]) {
    const bar = document.createElement('div')
    bar.style.height = height + '%'
    if (height === 100) bar.className = 'top'
    document.getElementById('bars').append(bar)
  }
  document.getElementById('more').addEventListener('click', () => {
    jobs += 1
    document.getElementById('line').textContent = jobs + ' jobs, made-up figures.'
  })
</script>
</body>
</html>
`

const NOTES = `# Release notes 2.4

Faster room loading, and the live screen now works on phones.

| Change | Who |
|---|---|
| Feed cursor | builder |
| Phone screen | designer |

\`\`\`bash
pnpm install --frozen-lockfile
\`\`\`

- [x] Written
- [ ] Merged
`

const CSV = `day,jobs,cost,note
2026-12-15,4,3.10,
2026-12-16,3,2.40,"Two steps, one retry"
2026-12-17,6,8.40,Release day
2026-12-18,3,2.75,
2026-12-19,5,3.55,"He said ""ship it"""
`

const JSON_FILE = JSON.stringify({
  name: 'feed',
  live: true,
  owner: null,
  limits: { page: 50, retries: 3 },
  agents: ['lead', 'builder', 'reviewer', 'designer'],
})

const TEXT = `Notes from the walk-through

1. The feed starts within a second.
2. A dropped connection comes back by itself.
3. ${'This line is long on purpose, to see that plain text wraps instead of running out of the panel. '.repeat(3)}
`

const SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 180" role="img" aria-label="Three agents in a row">
  <rect width="320" height="180" rx="16" fill="#eef1f8"/>
  <path d="M80 90h160" stroke="#9aa1ad" stroke-width="4"/>
  <circle cx="80" cy="90" r="28" fill="#7c5cff"/>
  <rect x="134" y="64" width="52" height="52" rx="12" fill="#19c39a"/>
  <path d="M240 60l30 52h-60z" fill="#ffb020"/>
  <script>window.top.sampleRan = true</script>
</svg>
`

function chunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
  const out = Buffer.alloc(body.length + 8)
  out.writeUInt32BE(data.length, 0)
  body.copy(out, 4)
  out.writeUInt32BE(crc32(body), body.length + 4)
  return out
}

/** A bar chart, 640 × 360, without any library. */
function chartPng(): Buffer {
  const [width, height] = [640, 360]
  const bars = [62, 48, 100, 55, 71, 18, 26]
  const rows = Buffer.alloc(height * (1 + width * 3))
  for (let y = 0; y < height; y += 1)
    for (let x = 0; x < width; x += 1) {
      const slot = Math.floor((x - 40) / 80)
      const bar = bars[slot]
      const inBar = bar !== undefined && x >= 40 && (x - 40) % 80 < 56
      const filled = inBar && y < 320 && y >= 320 - bar * 2.7
      const color = filled ? (bar === 100 ? 0x2f6fe0 : 0xa9c2f2) : y === 320 ? 0xc9ccd3 : 0xf6f7f9
      rows.writeUIntBE(color, y * (1 + width * 3) + 1 + x * 3, 3)
    }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(width, 0)
  head.writeUInt32BE(height, 4)
  head.set([8, 2, 0, 0, 0], 8)
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', head),
    chunk('IDAT', deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

/** One page with one line of text: the smallest PDF a reader opens without complaint. */
function onePagePdf(line: string): Buffer {
  const content = `BT /F1 24 Tf 72 720 Td (${line}) Tj ET`
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]
  let out = '%PDF-1.4\n'
  const offsets = objects.map((object, index) => {
    const at = out.length
    out += `${index + 1} 0 obj\n${object}\nendobj\n`
    return at
  })
  const xref = out.length
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (const at of offsets) out += `${String(at).padStart(10, '0')} 00000 n \n`
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(out, 'latin1')
}

export function sampleFiles(): SampleFile[] {
  const text = (name: string, content: string, upload?: string): SampleFile => ({
    name,
    bytes: Buffer.from(content, 'utf8'),
    ...(upload ? { upload } : {}),
  })
  return [
    text('jobs-this-week.html', HTML_PAGE, 'text/html'),
    text('release-notes.md', NOTES, 'text/markdown'),
    text('page.ts', CODE_TS.trimStart(), 'text/plain'),
    text('jobs.csv', CSV, 'text/csv'),
    text('settings.json', JSON_FILE, 'application/json'),
    text('walk-through.txt', TEXT, 'text/plain'),
    { name: 'jobs-chart.png', bytes: chartPng() },
    { name: 'one-page.pdf', bytes: onePagePdf('Release notes 2.4'), upload: 'application/pdf' },
    text('team.svg', SVG),
    { name: 'recording.bin', bytes: Buffer.from(Array.from({ length: 512 }, (_, i) => i % 256)) },
  ]
}
