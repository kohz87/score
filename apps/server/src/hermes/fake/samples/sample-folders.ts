import type { DatabaseSync } from 'node:sqlite'
import type { MediaStore } from '../../../media/store.ts'
import { sampleFiles, type SampleFile } from './sample-files.ts'
import { answer, closeTopic, handOver, openTopic } from './sample-turns.ts'

// RT.U1-18: folders with a folder in a folder, for Files in the panel: one file of them was handed over, the others were
// only written, and one is gone since.

const HANDED = 'site/index.html'
const GONE = 'site/old-front-page.html'

const TEXTS: Record<string, string> = {
  [HANDED]: `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Harbour walk</title>
<style>
  body { margin: 0; padding: 40px 32px; font: 17px/1.6 system-ui, sans-serif; color: #1d1f24; background: #f4f1ea; }
  h1 { margin: 0 0 8px; font-size: 32px; }
  ol { padding-left: 20px; }
</style></head>
<body>
<h1>Harbour walk</h1>
<p>Two hours along the water, with three stops.</p>
<ol><li>The old crane</li><li>The fish market</li><li>The lighthouse</li></ol>
</body>
</html>
`,
  'site/styles/page.css': 'body {\n  margin: 0;\n  font: 17px/1.6 system-ui, sans-serif;\n}\n',
  'site/scripts/map.ts':
    "export const stops = ['The old crane', 'The fish market', 'The lighthouse']\n\nexport const next = (at: number) => stops[(at + 1) % stops.length]\n",
  'site/data/stops.csv': 'stop,minutes\nThe old crane,25\nThe fish market,40\nThe lighthouse,55\n',
  'site/README.md':
    '# Harbour walk\n\nOpen `index.html`. The stops are in `data/stops.csv`.\n\n- [x] Page\n- [ ] Map\n',
}
const PICTURE = 'site/pictures/chart.png'

/** The files as they lie in the agent's folder. */
export function folderFiles(): SampleFile[] {
  const chart = sampleFiles().find((file) => file.name === 'jobs-chart.png')!
  return [
    ...Object.entries(TEXTS).map(([name, text]) => ({ name, bytes: Buffer.from(text, 'utf8') })),
    { name: PICTURE, bytes: chart.bytes },
  ]
}

/** The job that made them, with the steps that wrote each. */
export function seedFolders(
  sqlite: DatabaseSync,
  media: MediaStore,
  roomId: string,
  agentId: string,
  startMs: number,
): void {
  const topic = openTopic(sqlite, roomId, 'folders', 'A small site', startMs)
  answer(
    sqlite,
    topic,
    agentId,
    'Make a small site for the harbour walk, in a folder of its own.',
    'It is in `site`. The page is ready; the map comes next.',
    {
      steps: [GONE, ...folderFiles().map((file) => file.name)].map((name) => ({
        ...{ tool: 'write_file', args: name, result: 'Written.' },
      })),
    },
  )
  handOver(sqlite, media, topic, agentId, [{ kind: 'workspace', agentId, path: HANDED }])
  closeTopic(sqlite, topic)
}
