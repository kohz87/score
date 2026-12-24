import type * as Contract from '../src/index.ts'
import * as contract from '../src/index.ts'
import { at } from './fixtures-common.ts'

export const boardIds = {
  first: '00000000-0000-4000-8000-000000000001',
  second: '00000000-0000-4000-8000-000000000002',
  link: '00000000-0000-4000-8000-000000000003',
  change: '00000000-0000-4000-8000-000000000004',
}
const you = { kind: 'person', id: 'you', name: 'You' } satisfies Contract.BoardAuthor
const builder = { kind: 'agent', id: 'builder', name: 'Builder' } satisfies Contract.BoardAuthor
export const newItem = {
  id: boardIds.first,
  kind: 'sticky',
  x: 60,
  y: 90,
  w: 180,
  h: 80,
  colour: '#ffd666',
  text: 'Draft notes',
} satisfies Contract.BoardNewItem
export const newImage = {
  ...{ ...newItem, kind: 'image', w: 480, h: 270, text: 'Screenshot' },
  image: { mediaId: boardIds.second, w: 1_920, h: 1_080 },
} satisfies Contract.BoardNewItem
const item = { ...newItem, textRev: 1, layer: 1, by: builder } satisfies Contract.BoardItem
const link = {
  id: boardIds.link,
  from: boardIds.first,
  to: boardIds.second,
  by: you,
} satisfies Contract.BoardLink
/** One of each kind. */
export const boardChanges = [
  { type: 'add', item: newItem },
  { type: 'move', id: boardIds.first, x: 0, y: 20_000 },
  { type: 'size', id: boardIds.first, w: 20, h: 4_000, x: 0, y: 20_000 },
  { type: 'text', id: boardIds.first, text: '', baseRev: 1 },
  { type: 'layer', id: boardIds.first, to: 'back' },
  { type: 'delete', id: boardIds.first },
  { type: 'connect', id: boardIds.link, from: boardIds.first, to: boardIds.second },
  { type: 'disconnect', id: boardIds.link },
] satisfies Contract.BoardChange[]
const request = { changeId: boardIds.change, change: boardChanges[0]! }
export const storedChange = {
  boardId: 'board-1',
  seq: 3,
  changeId: boardIds.change,
  change: boardChanges[0]!,
  by: you,
  owner: builder,
  layer: 1,
  runId: null,
  at,
  undoes: 2,
} satisfies Contract.StoredBoardChange
const summary = { id: 'board-1', name: 'Release 2.4 plan', seq: 3, items: 1 }
export const boardChanged = { boardId: 'board-1', changes: [storedChange] }
export const boardUpserted = { id: 'board-1', name: 'Release 2.4 plan', deleted: false }

export const boardCases = [
  ['BoardIdSchema', 'board-1', ''],
  ['BoardNameSchema', 'Release 2.4 plan', ' \n '],
  ['BoardTextSchema', 'two\nlines', 'x'.repeat(2_001)],
  ['BoardSeqSchema', 1, 0],
  ['BoardPartIdSchema', boardIds.first, 'i1'],
  ['BoardChangeIdSchema', boardIds.change, 'again'],
  ['BoardItemKindSchema', 'frame', 'circle'],
  ['BoardColourSchema', '#2a2f39', 'red;background:url(//x)'],
  ['BoardLayerSchema', -3, 0.5],
  ['BoardAuthorSchema', you, { kind: 'server', id: 'x', name: 'X' }],
  ['BoardImageSchema', newImage.image, { ...newImage.image, url: 'https://x.example/a.png' }],
  ['BoardNewItemSchema', newItem, { ...newItem, by: builder }],
  ['BoardItemSchema', item, newItem],
  ['BoardLinkSchema', link, { ...link, by: undefined }],
  ['BoardChangeSchema', boardChanges[1], { ...boardChanges[1], x: 1.5 }],
  ['BoardChangeRequestSchema', request, { ...request, runId: 'run-1' }],
  [
    'BoardChangeResultSchema',
    { status: 'conflict', current: 'Theirs', currentRev: 2, by: builder },
    { status: 'conflict' },
  ],
  ['StoredBoardChangeSchema', storedChange, { ...storedChange, by: undefined }],
  ['BoardSummarySchema', summary, { ...summary, seq: -1 }],
  ['BoardChatRequestSchema', { agentId: 'builder' }, { agentId: 'builder', model: 'deep' }],
  ['BoardListSchema', { boards: [summary] }, { boards: [{}] }],
  ['BoardSchema', { ...summary, items: [item], links: [link] }, summary],
  ['BoardNameRequestSchema', { name: 'Plan' }, { name: 'x'.repeat(121) }],
  [
    'BoardChangesSchema',
    { seq: 3, reset: false, changes: [storedChange] },
    { seq: 3, changes: [storedChange] },
  ],
  ['BoardChangesRequestSchema', { changes: [request] }, { changes: [] }],
  [
    'BoardChangesResponseSchema',
    { seq: 3, results: [{ status: 'applied', seq: 3 }, { status: 'gone' }] },
    { seq: 3, results: [{ status: 'refused' }] },
  ],
  [
    'BoardUndoRequestSchema',
    { changeId: boardIds.change, runId: 'run-1' },
    { changeId: boardIds.change, runId: 'run-1', seq: 1 },
  ],
  [
    'BoardUndoResponseSchema',
    { seq: 5, undone: [3], stayed: [{ seq: 2, reason: 'Builder has changed this card since.' }] },
    { seq: 5, undone: [3], stayed: [2] },
  ],
  ['BoardChangedSchema', boardChanged, { boardId: 'board-1', changes: [] }],
  ['BoardUpsertedSchema', boardUpserted, { id: 'board-1', name: 'Plan' }],
] as const satisfies ReadonlyArray<readonly [keyof typeof contract, unknown, unknown]>
