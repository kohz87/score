// Draws the made-up desktops fake mode shows as live pictures (apps/server/src/hermes/fake/desktops/*.png): a terminal, an
// image editor and a browser page. Run it by hand after changing a picture here: node scripts/fake-desktops.mjs
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from '@playwright/test'

const root = join(import.meta.dirname, '..')
const out = join(root, 'apps/server/src/hermes/fake/desktops')
const font = (family, file, weight) =>
  `@font-face{font-family:'${family}';font-weight:${weight};src:url(data:font/woff2;base64,${readFileSync(
    join(root, 'apps/web/node_modules/@fontsource', file),
  ).toString('base64')})}`

const css = `${font('Mono', 'jetbrains-mono/files/jetbrains-mono-latin-400-normal.woff2', 400)}
${font('Text', 'hanken-grotesk/files/hanken-grotesk-latin-400-normal.woff2', 400)}
${font('Text', 'hanken-grotesk/files/hanken-grotesk-latin-600-normal.woff2', 600)}
*{box-sizing:border-box}body{margin:0;width:960px;height:600px;position:relative;overflow:hidden;background:#2a3242;font:15px/1.5 Text}
.win{position:absolute;border-radius:9px;overflow:hidden;border:1px solid #3a404c;box-shadow:0 12px 34px #0006;display:flex;flex-direction:column}
.bar{flex:none;height:32px;padding:0 13px;display:flex;align-items:center;gap:18px;background:#1a1d24;color:#9aa1ad;font:13px Mono}
.bar.l{background:#e3e6ec;color:#3d424c}
.term{flex:1;margin:0;padding:13px 16px;background:#0f1115;color:#e8eaee;font:15.5px/1.55 Mono;white-space:pre}
.g{color:#7fd6a4}.d{color:#8f96a3}.b{color:#8fb6ff}
.dock{position:absolute;left:0;right:0;bottom:0;height:30px;background:#1b202b;color:#c3c8d1;font:13px/30px Text;padding:0 14px;display:flex;gap:18px}
.dock b{color:#fff;font-weight:600}.dock i{margin-left:auto;font-style:normal}`

const pointer = (x, y) =>
  `<svg style="position:absolute;left:${x}px;top:${y}px;filter:drop-shadow(0 2px 2px #0008)" width="20" height="26" viewBox="0 0 20 26"><path d="M2 1v19l5-5 4 9 4-2-4-8h7z" fill="#111318" stroke="#fff" stroke-width="1.6"/></svg>`
const dock = (open, at) => `<div class="dock"><b>${open}</b><i>${at}</i></div>`

// The same work as builder's recorded steps in the demo.
const TERMINAL = [
  '<span class="g">~/activity-feed</span> $ git status',
  'On branch pagination\nChanges not staged for commit:\n  <span class="b">modified:</span> src/activity-feed.ts\n  <span class="b">modified:</span> src/activity-feed.test.ts',
  '<span class="g">~/activity-feed</span> $ pnpm test -- pagination',
  ' <span class="g">✓</span> keeps the order across pages\n <span class="g">✓</span> returns 20 events a page\n <span class="g">✓</span> last page has no cursor',
  '12 checks passed <span class="d">(1.8s)</span>',
  '<span class="g">~/activity-feed</span> $ <span class="d">▌</span>',
]
const terminal = (lines) => `
<div class="win" style="right:36px;bottom:54px;width:280px;height:250px;background:#f4f2ee"><div class="bar l">README.md</div>
<div style="padding:14px 18px;color:#3d424c"><b style="font-size:19px;color:#1d1f24">Activity feed</b><br>Shows what happened, newest first, 20 events a page.</div></div>
<div class="win" style="left:52px;top:40px;width:650px;height:462px"><div class="bar">● ● ●<span>terminal</span></div>
<pre class="term">${TERMINAL.slice(0, lines).join('\n')}</pre></div>${dock('Terminal', '10:24')}`

const swatches = ['#111318', '#ffffff', '#e0a526', '#2fbf8f', '#6b4eff', '#ec5f7e']
const editor = (title, zoom) => `
<div class="win" style="left:34px;top:26px;width:892px;height:520px;background:#33363f">
<div class="bar">● ● ●<span>Image editor · banner.png</span><span style="margin-left:auto">${zoom}</span></div>
<div style="flex:1;display:flex"><div style="width:52px;background:#23262e;color:#c3c8d1;font:19px/40px Text;text-align:center;padding-top:8px">↖<br>▭<br>◯<br>T<br>✎</div>
<div style="flex:1;display:grid;place-items:center"><div style="position:relative;width:600px;height:316px;background:linear-gradient(120deg,#f7d9a8,#f2a3b0 60%,#8f7bff);overflow:hidden">
<div style="position:absolute;right:62px;top:46px;width:120px;height:120px;border-radius:50%;background:#fff3cf"></div>
<div style="position:absolute;left:0;right:0;bottom:0;height:88px;background:#2b2552;clip-path:polygon(0 60%,24% 12%,46% 66%,70% 20%,100% 70%,100% 100%,0 100%)"></div>
${title ? `<div style="position:absolute;left:34px;top:56px;padding:4px 10px;outline:1.5px dashed #2563eb;color:#1d1f24;font:600 44px/1.1 Text">Activity feed<div style="font:400 20px/1.5 Text">Everything that happened, in order</div></div>` : ''}
</div></div><div style="width:150px;background:#23262e;color:#c3c8d1;padding:12px;font-size:13px">Colours<div style="display:flex;flex-wrap:wrap;gap:6px;margin:6px 0 14px">${swatches.map((c) => `<span style="width:22px;height:22px;border-radius:4px;background:${c}"></span>`).join('')}</div>Layers<br>${title ? '<b style="color:#fff">Title</b><br>' : ''}Hills<br>Sun<br>Sky</div></div></div>
${title ? pointer(452, 262) : pointer(60, 212)}${dock('Image editor', '10:24')}`

const EVENTS = [
  ['builder', 'Added the page size to the feed', '10:21'],
  ['lead', 'Asked for 20 events a page', '10:17'],
  ['builder', 'Ran the pagination checks', '10:14'],
  ['designer', 'Shared a banner for the page', '10:06'],
  ['lead', 'Opened the job “Activity feed”', '09:58'],
  ['builder', 'Wrote the first version', '09:41'],
  ['designer', 'Drew the empty page', '09:30'],
]
const browser = (page) => `
<div class="win" style="left:34px;top:26px;width:892px;height:520px;background:#fff"><div class="bar l">● ● ●<span>Activity feed</span></div>
<div style="padding:8px 14px;background:#f1f3f6;color:#3d424c;font:13px Mono"><span style="display:block;background:#fff;border-radius:99px;padding:5px 14px">← → ⟳ &nbsp; http://localhost:5173/feed${page > 1 ? `?page=${page}` : ''}</span></div>
<div style="padding:18px 60px;color:#1d1f24"><div style="font:600 28px/1.3 Text">Activity feed</div>
${EVENTS.slice((page - 1) * 2, (page - 1) * 2 + 5)
  .map(
    ([who, what, at]) =>
      `<div style="display:flex;gap:14px;padding:11px 0;border-bottom:1px solid #e3e6ec"><b style="width:76px">${who}</b><span style="flex:1">${what}</span><span style="color:#626875">${at}</span></div>`,
  )
  .join('')}
<div style="display:flex;gap:10px;margin-top:16px;align-items:center"><span style="border:1px solid #c9cdd6;border-radius:8px;padding:5px 14px">Newer</span><span style="background:#1d1f24;color:#fff;border-radius:8px;padding:5px 14px">Older</span><span style="color:#626875">Page ${page} of 3</span></div></div></div>
${page === 1 ? pointer(196, 468) : pointer(206, 474)}${dock('Browser', '10:24')}`

const PICTURES = {
  'terminal-1': terminal(2),
  'terminal-2': terminal(3),
  'terminal-3': terminal(4),
  'terminal-4': terminal(6),
  'image-editor-1': editor(false, '100%'),
  'image-editor-2': editor(true, '100%'),
  'browser-1': browser(1),
  'browser-2': browser(2),
}

mkdirSync(out, { recursive: true })
const session = await chromium.launch()
const page = await session.newPage({ viewport: { width: 960, height: 600 } })
for (const [name, body] of Object.entries(PICTURES)) {
  await page.setContent(`<!doctype html><style>${css}</style>${body}`)
  await page.evaluate('document.fonts.ready')
  await page.screenshot({ path: join(out, `${name}.png`) })
}
await session.close()
