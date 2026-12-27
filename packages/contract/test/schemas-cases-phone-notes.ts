import type * as contract from '../src/index.ts'

// Valid and invalid examples of the shapes of Knowledge on a phone (decision 238).

const at = '2026-12-27T10:00:00.000Z'
const key = 'a-key-of-the-phone'
const path = 'Projects/Plan.md'
const etag = 'a'.repeat(32)
const commit = 'b'.repeat(40)
const uuid = '5b1f3b46-55de-4a53-8d0a-2f0f7c0f9a77'
const SIGN = '\uFFFC'
const row = { path, title: 'Plan', changed: at, tags: ['work'], hidden: false }
const all = { folders: ['Projects'], notes: [row], tags: [{ tag: 'work', count: 1 }], memory: [{ agentId: 'lead', count: 3 }], more: false, files: [{ path: 'a.pdf', changed: at }] } // prettier-ignore
const picture = { at: 5, n: 0, alt: 'a dot', type: 'image/png', bytes: 70 }
const note = {
  ...{ path, title: 'Plan', titleFrom: 'heading', etag, text: `text ${SIGN}`, pictures: [picture] },
  ...{ properties: 4, tags: [], links: [{ target: 'Other', path: null }], readOnly: null },
  linkedFrom: [{ path: 'Other.md', title: 'Other', line: 'See [[Plan]]', changed: at }],
  ...{ hidden: false, mainAgentReads: true },
}
const change = { from: 3, to: 5, insert: 'new' }
const fact = { path: 'Memory/lead/About you.md', line: 'c'.repeat(32), text: 'Likes short mails', etag, from: { words: 'You wrote this', at, chatId: null } } // prettier-ignore

export const phoneNoteCases = [
  ['AppNoteRowSchema', row, { ...row, hidden: undefined }],
  ['AppNotesSchema', all, { ...all, notes: Array(3001).fill(row) }],
  ['AppNoteSearchQuerySchema', { q: '#work plan' }, { q: 'a'.repeat(201) }],
  ['AppNoteSearchSchema', { items: [{ path, title: 'Plan', changed: at, line: [{ text: 'plan', hit: true }] }], count: 80 }, { items: [{ path, title: 'Plan', changed: at, line: 'plan' }], count: 1 }], // prettier-ignore
  ['AppNoteQuerySchema', { path }, { path: '' }],
  ['AppNoteSchema', note, { ...note, readOnly: 'yes' }],
  ['AppNotePictureQuerySchema', { path, etag, n: '0' }, { path, etag, n: '-1' }],
  ['AppNoteChangeSchema', { ...change, insert: SIGN, picture: uuid }, { ...change, insert: SIGN + SIGN, picture: uuid }], // prettier-ignore
  ['AppNoteSaveRequestSchema', { path, etag, changes: [change, { ...change, from: 5 }] }, { path, etag, changes: [change, { ...change, from: 4 }] }], // prettier-ignore
  ['AppNoteSavedSchema', { etag, history: 'committed' }, { etag, history: 'saved' }],
  ['AppNoteChangedSchema', { etag }, { etag: null }],
  ['AppNoteNewRequestSchema', { key, folder: '', title: '', text: '', from: 'Plan.md' }, { key, folder: '', title: '', text: '', from: '' }], // prettier-ignore
  ['AppNoteMadeSchema', { id: path, nowHidden: true }, { id: path }],
  ['AppNoteTagRequestSchema', { path, add: ['Work'] }, { path, add: ['!'] }],
  ['AppNoteTaggedSchema', { etag, tags: ['work'] }, { etag }],
  [
    'AppNoteMoveRequestSchema',
    { key, path, etag, to: 'Plan B.md' },
    { key, path, to: 'Plan B.md' },
  ],
  ['AppNoteMovedSchema', { path, etag, nowHidden: false }, { path, etag }],
  ['AppNoteDeleteRequestSchema', { key, path, etag }, { key, path }],
  ['AppNoteDeletedSchema', { commit }, { commit: 'HEAD' }],
  ['AppNotesDeletedSchema', { items: [{ path, title: 'Plan', at, commit }] }, { items: [{ path, title: 'Plan', at, commit: '--all' }] }], // prettier-ignore
  ['AppNoteBringBackRequestSchema', { key, path, commit }, { key, path, commit: 'main' }],
  ['AppNoteBroughtBackSchema', { path, etag, nowHidden: true }, { path, etag }],
  ['AppNoteVersionsSchema', { items: [{ commit, at, by: 'You', words: 'Changed' }] }, { items: [{ commit, at: 'now', by: 'You', words: 'Changed' }] }], // prettier-ignore
  ['AppNoteVersionQuerySchema', { path, commit: '0000001a' }, { path, commit: '1a' }],
  ['AppNoteVersionSchema', { text: '' }, { body: '' }],
  ['AppNoteRestoreRequestSchema', { key, path, etag, commit }, { key, path, commit }],
  ['AppNoteRestoredSchema', { etag, nowHidden: false }, { etag }],
  ['AppMemoryFactSchema', fact, { ...fact, from: { words: 'You wrote this', at } }],
  ['AppMemorySchema', { state: 'ready', kept: 'score', facts: [fact], git: 'no' }, { state: 'ready', kept: 'score', facts: [fact] }], // prettier-ignore
  ['AppMemoryCorrectRequestSchema', { key, path: fact.path, line: fact.line, etag, text: 'Likes long mails' }, { key, path: fact.path, line: fact.line, etag, text: 'Two\nlines' }], // prettier-ignore
  ['AppMemoryCorrectedSchema', { etag }, { tag: etag }],
  ['AppMemoryForgetRequestSchema', { key, path: fact.path, line: fact.line }, { key, path: fact.path }], // prettier-ignore
] as const satisfies ReadonlyArray<readonly [keyof typeof contract, unknown, unknown]>
