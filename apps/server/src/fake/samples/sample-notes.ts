// Eight notes in three folders and one file (RT.R4-10), for the pages of Knowledge with something in them.

export const NOTE_FOLDERS = ['Product', 'Decisions', 'How we work'] as const

export const SAMPLE_NOTES: Record<string, string> = {
  'Product/Release 2.4.md': `---
tags: [release]
---
# Release 2.4

The activity feed, a calmer empty state, and faster exports. Out on the first Monday of the month.

- Scope: [[Product/Activity feed]] and [[Product/Exports]]
- Steps: [[How we work/Release checklist]]
- Numbers behind it: [[Product/jobs-per-week.csv]]
`,
  'Product/Activity feed.md': `# Activity feed

What happened on a team, newest first, fifty lines a page.

The order follows [[Decisions/Cursor over offset]]. The empty state is one quiet line; the drawing is in [[Decisions/One quiet line]].
`,
  'Product/Exports.md': `# Exports

CSV and PDF, made in the background. Large ones say when they are ready.

Open: exports over 100 MB still time out. See [[Product/Release 2.4]].
`,
  'Decisions/Cursor over offset.md': `---
tags: [decision]
---
# Cursor over offset

We page by \`(created_at, id)\`. With an offset, a new event moved every page by one line.

Decided for the [[Product/Activity feed]]; the audit log follows later.
`,
  'Decisions/One quiet line.md': `---
tags: [decision, design]
---
# One quiet line

An empty page says in one line what will be there and how to begin. No picture, no second button.
`,
  'How we work/Release checklist.md': `# Release checklist

1. The full check is green
2. Notes are written, see [[How we work/Writing notes]]
3. Somebody who didn't build it has looked at it, see [[How we work/Reviews]]
4. Back up, install, look at it once more
`,
  'How we work/Reviews.md': `# Reviews

One review for each change, after its fixes. A finding names the file, the line and what goes wrong.
`,
  'How we work/Writing notes.md': `# Writing notes

Short sentences and plain words. Say what changed for the reader, not what we did. An example: [[Product/Release 2.4]].
`,
}

export const SAMPLE_FILE = {
  path: 'Product/jobs-per-week.csv',
  text: 'week,done,failed\n2026-W47,41,3\n2026-W48,46,2\n2026-W49,52,4\n2026-W50,58,1\n',
}
