// The files of the made-up project, from the prototype's own (docs/design/v2/prototype/code.js), and what was done to them.

export const FEED = 'apps/server/src/rooms/feed.ts'
export const FEED_TEST = 'apps/server/src/rooms/feed.test.ts'
export const FIX = 'fix/feed-order'

type Files = Readonly<Record<string, string>>

const feed = (order: string) => `import { db } from '../db'

// Live activity feed for a room.
export async function loadFeed(roomId: string, since: number) {
  const rows = await db.events.where({ roomId }).above(since)
  return rows.sort((a, b) => ${order})
}
`
const FIRST: Files = {
  [FEED]: feed('a.at - b.at'),
  'apps/web/src/room/Feed.tsx': `export function Feed({ rows }) {
  return (
    <ol className="feed">
      {rows.map(r => <li key={r.id}>{r.text}</li>)}
    </ol>
  )
}
`,
  'package.json': `{
  "name": "score",
  "version": "2.4.0",
  "private": true
}
`,
}
const TEST = `import { loadFeed } from './feed'

test('keeps events in the same millisecond', async () => {
  const rows = await loadFeed('room-1', 0)
  expect(rows).toHaveLength(3)
})
`
const IN_ORDER = `
test('sorts two of one millisecond by their number', async () => {
  const rows = await loadFeed('room-2', 0)
  expect(rows.map(r => r.seq)).toEqual([1, 2])
})
`

export interface SampleCommit {
  /** Whose head it is, and after which of the others it comes. */
  branches: readonly string[]
  after: number | null
  message: string
  minutesAgo: number
  files: Files
}
/** The current branch is the first one of the third. */
export const COMMITS: readonly SampleCommit[] = [
  { branches: [], after: null, message: 'Room feed', minutesAgo: 2880, files: FIRST },
  {
    ...{ branches: ['main'], after: 0, minutesAgo: 1500 },
    message: 'Keep events in the same millisecond',
    files: { [FEED_TEST]: TEST },
  },
  {
    ...{ branches: ['release/2.4'], after: 1, message: 'Release notes 2.4', minutesAgo: 20 },
    files: {
      'docs/upgrade-2.4.md':
        '# Upgrading to 2.4\n\n## Upgrading from 2.3\n1. Back up the data folder.\n2. Run score migrate.\n3. Restart.\n',
      'CHANGELOG.md':
        '# Changelog\n\n## 2.4\n- Faster room loading\n- Live screen on phones\n- Cost per model in Usage\n',
    },
  },
  {
    ...{ branches: [FIX], after: 1, message: 'Sort the feed by time, then number', minutesAgo: 65 },
    files: { [FEED]: feed('a.at - b.at || a.seq - b.seq'), [FEED_TEST]: TEST + IN_ORDER },
  },
]
/** What lies in the folder and in no commit. */
export const UNCOMMITTED: Files = { [FEED]: feed('a.at - b.at || a.seq - b.seq') }

/** What `builder` makes of the feed when a comment on it arrives. */
export const FEED_AFTER_COMMENT = `import { db } from '../db'

// Live activity feed for a room. Two events can have one time, so their number decides.
const inOrder = (a, b) => a.at - b.at || a.seq - b.seq

export async function loadFeed(roomId: string, since: number) {
  const rows = await db.events.where({ roomId }).above(since)
  return rows.sort(inOrder)
}
`
