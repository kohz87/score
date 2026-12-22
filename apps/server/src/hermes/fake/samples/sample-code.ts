// The code blocks of the rendering samples (RT.U1-11): one of each language the chat colours, and the awkward sizes.

const fence = (language: string, code: string) => `\`\`\`${language}\n${code.trim()}\n\`\`\``

export const CODE_TS = `
// One page of the feed, newest first.
import { z } from 'zod'

const CursorSchema = z.object({ createdAt: z.string(), id: z.number() })
export type Cursor = z.infer<typeof CursorSchema>

export async function page(after: Cursor | null, size = 50): Promise<Event[]> {
  if (size > 200) throw new Error(\`At most 200 events, not \${size}\`)
  const rows = await db.events.newerThan(after, { limit: size })
  return rows.map((row) => ({ ...row, seen: false }))
}
`

const PYTHON = `
from dataclasses import dataclass

@dataclass
class Event:
    """One line of the feed."""
    id: int
    text: str = ""

def newest(events: list[Event], size: int = 50) -> list[Event]:
    # Two events in one millisecond both stay.
    return sorted(events, key=lambda e: e.id, reverse=True)[:size]
`

const BASH = `
#!/usr/bin/env bash
set -euo pipefail
# Build, then test only what changed.
for package in web server; do
  pnpm --filter "@score/$package" build
done
if [ "\${1:-}" = "--test" ]; then pnpm test; fi
`

const JSON_CODE = `
{
  "name": "feed",
  "port": 5173,
  "live": true,
  "owner": null,
  "tags": ["events", "browser"]
}
`

const SQL = `
-- Jobs a day, this week
SELECT date(created_at) AS day, count(*) AS jobs
FROM jobs
WHERE state = 'done' AND created_at > '2026-12-14'
GROUP BY day
ORDER BY day DESC
LIMIT 7;
`

const CSS = `
/* The quiet card */
.card {
  color: #1d1f24;
  padding: 16px 24px;
  border-radius: var(--r-card);
}
@media (max-width: 600px) {
  .card:hover { padding: 12px; }
}
`

const HTML = `
<!doctype html>
<!-- The smallest page -->
<html lang="en">
  <body class="feed" data-live="true">
    <h1>Activity feed</h1>
    <button type="button" onclick="start()">Start &amp; watch</button>
    <script>start()</script>
  </body>
</html>
`

const YAML = `
# Which checks run, and when
name: check
on: [push, pull_request]
jobs:
  test:
    runs-on: ubuntu-latest
    timeout-minutes: 15
    steps:
      - uses: "actions/checkout@v4"
      - run: pnpm check
`

const DIFF = `
diff --git a/api/events.py b/api/events.py
--- a/api/events.py
+++ b/api/events.py
@@ -4,4 +4,5 @@ PAGE_SIZE = 50
 def page(after):
-    rows = db.events.where(created_at__gt=after)
+    # (created_at, id): two events in one millisecond both come through.
+    rows = db.events.where(cursor__gt=after)
     return rows[:PAGE_SIZE]
`

const PLAIN = `
feed/
  events.py       reads
  test_events.py  12 tests
  README.md
`

/** 200 lines: the block must stay readable, and its copy button in reach. */
const LONG_CODE = Array.from({ length: 200 }, (_, index) =>
  index % 10 === 0
    ? `// Step ${index / 10 + 1}`
    : `export const step${String(index).padStart(3, '0')} = { order: ${index}, name: 'step ${index}', done: ${index % 3 === 0} }`,
).join('\n')

const WIDE_CODE = `const query = "${'SELECT id, created_at, kind, text FROM events WHERE created_at > ? '.repeat(5)}"
const short = 1`

export const CODE_FIRST = [
  'Here is the page function, and the same in Python:',
  fence('typescript', CODE_TS),
  fence('python', PYTHON),
  'To build it:',
  fence('bash', BASH),
  'And what it reads at the start:',
  fence('json', JSON_CODE),
].join('\n\n')

export const CODE_SECOND = [
  'The other files, one of each kind.',
  fence('sql', SQL),
  fence('css', CSS),
  fence('html', HTML),
  fence('yaml', YAML),
  'A block without a language:',
  fence('', PLAIN),
].join('\n\n')

export const CODE_DIFF = [
  'This is the whole change. Two lines in, one out:',
  fence('diff', DIFF),
].join('\n\n')

export const CODE_SIZES = [
  'All 200 steps in one file:',
  fence('ts', LONG_CODE),
  'And one line that is much wider than the chat:',
  fence('ts', WIDE_CODE),
].join('\n\n')
