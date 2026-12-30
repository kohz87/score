import fc from 'fast-check'
import { expect, test } from 'vitest'
import { jobRunInput } from '../../src/domain/exchanges/context.ts'
import { MessageRunSchema, reserveMessageRun } from '../../src/domain/message-runs.ts'
import { storeMessage } from '../../src/domain/rooms.ts'
import { fitHistory } from '../../src/runtimes/score/context.ts'
import {
  fatesOf,
  MOST_PICTURES,
  PICTURE_TOKENS,
  pictureRules,
  type PersonPicture,
} from '../../src/runtimes/score/picture-rules.ts'
import { personPictures } from '../../src/runtimes/score/pictures.ts'
import type { ToolEntry } from '../../src/runtimes/score/tool-pairs.ts'
import { liveEntries } from '../../src/runtimes/score/transcript.ts'
import { AGENTS, AT, ended, engineSuite, rows } from './engine-helpers.ts'
import { imagesOf, keep, message, pictures, sees, turnOf } from './chat-pictures-helpers.ts'

// The limits of the person's pictures, and whose pictures an agent gets (NEW A7-1, NEW A7-2).

engineSuite()

const MB = 1024 * 1024
const KINDS = ['anthropic', 'google', 'openai', 'openai-compatible'] as const
const TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/bmp', null] as const
const picture: fc.Arbitrary<PersonPicture> = fc.record({
  mediaId: fc.nat(30).map((n) => `m${n}`),
  contentType: fc.constantFrom(...TYPES),
  bytes: fc.oneof(fc.integer({ min: 1, max: 9 * MB }), fc.integer({ min: 1, max: 50_000 })),
})
/** One id is one file. */
const chat = fc
  .array(fc.array(picture, { maxLength: 12 }), { minLength: 1, maxLength: 6 })
  .map((messages) => {
    const files = new Map<string, PersonPicture>()
    return messages.map((own) =>
      own.map((one) => files.get(one.mediaId) ?? (files.set(one.mediaId, one), one)),
    )
  })

test('one request never holds more or larger pictures than its vendor and window allow, the newest first', () => {
  fc.assert(
    fc.property(
      chat,
      fc.constantFrom(...KINDS),
      fc.constantFrom(null, 4000, 20_000, 200_000),
      (messages, kind, windowTokens) => {
        const rules = pictureRules(kind, windowTokens)
        const entries = messages.map((own) => ({ pictures: own }))
        const said = { earlier: entries.slice(0, -1), own: entries.slice(-1) }
        const fates = fatesOf(said, rules)
        const all = entries.flatMap((entry) =>
          entry.pictures.map((one, index) => ({ one, fate: fates.get(entry)![index]! })),
        )
        const sent = all.filter(({ fate }) => fate === 'sent').map(({ one }) => one)
        expect(sent.length).toBeLessThanOrEqual(Math.min(rules.most, MOST_PICTURES))
        expect(new Set(sent.map(({ mediaId }) => mediaId)).size).toBe(sent.length)
        const ofEarlier = said.earlier.flatMap((entry) => fates.get(entry) ?? [])
        expect(ofEarlier.filter((fate) => fate === 'sent').length).toBeLessThanOrEqual(3)
        expect(sent.reduce((sum, { bytes }) => sum + bytes, 0)).toBeLessThanOrEqual(12 * MB)
        for (const { contentType, bytes } of sent) {
          expect(rules.types).toContain(contentType)
          expect(bytes).toBeLessThanOrEqual(rules.each)
        }
        // Never an older one in the place of a newer one that would do.
        const limit = all.findLastIndex(({ fate }) => fate === 'limit')
        const oldest = all.findIndex(({ fate }) => fate === 'sent')
        if (limit !== -1 && oldest !== -1) expect(limit).toBeLessThan(oldest)
        // The newest that the vendor takes always goes.
        const takes = ({ contentType, bytes }: PersonPicture) =>
          contentType !== null && rules.types.includes(contentType) && bytes <= rules.each
        const newest = all.findLast(({ one }) => takes(one))
        if (newest) expect(newest.fate).toBe('sent')
        expect(all.every(({ fate, one }) => (fate === 'gone') === (one.contentType === null))).toBe(
          true,
        )
        for (const own of fatesOf(said, null).values())
          expect(new Set(own)).toEqual(new Set(['model']))
      },
    ),
  )
})

test('the pictures of a request count against its window, and those left out are named', () => {
  fc.assert(
    fc.property(
      chat,
      fc.constantFrom(null, 8000, 30_000),
      fc.boolean(),
      (messages, windowTokens, takes) => {
        const history = messages.slice(0, -1).flatMap((own, i): ToolEntry[] => [
          { seq: 2 * i + 1, turnId: `t${i}`, role: 'user', text: `Q${i}`, pictures: own },
          { seq: 2 * i + 2, turnId: `t${i}`, role: 'assistant', text: `A${i}` },
        ])
        const own = messages.at(-1)!
        const fitted = fitHistory({
          ...{ system: 'S', history, input: 'Now', inputPictures: own, windowTokens },
          ...{ maxOutputTokens: 100, drop: 'none', pictures: takes },
        })
        const images = imagesOf(fitted)
        expect(fitted.tooBig).toBe(false)
        if (!takes) expect(images).toEqual([])
        expect(images.length).toBeLessThanOrEqual(MOST_PICTURES)
        if (windowTokens !== null)
          expect(images.length * PICTURE_TOKENS).toBeLessThanOrEqual(windowTokens * 0.8)
        // Each message of the request that had pictures says something of them.
        for (const { role, parts } of fitted.messages) {
          if (role !== 'user') continue
          const text = parts.map((part) => (part.kind === 'text' ? part.text : '')).join()
          const had = text.startsWith('Now')
            ? own
            : messages[Number(/^Q(\d+)/.exec(text)?.[1] ?? NaN)]
          expect(text.includes('[Score: ')).toBe((had?.length ?? 0) > 0)
        }
      },
    ),
  )
})

test('an agent gets the pictures of its own chat only, whatever ids the texts name', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.array(
        fc.record({
          agentId: fc.constantFrom('builder', 'reviewer'),
          own: fc.nat(2),
          names: fc.array(fc.nat(8), { maxLength: 3 }),
          deleted: fc.boolean(),
        }),
        { minLength: 2, maxLength: 5 },
      ),
      async (turns) => {
        const world = sees()
        const { db } = world
        const mine = new Map<string, Set<string>>([
          ['builder', new Set()],
          ['reviewer', new Set()],
        ])
        for (const [n, { agentId, own, names, deleted }] of turns.entries()) {
          const ids = Array.from({ length: own }, (_, i) => keep(db, `m${n * 2 + i}`))
          const text = `Show ${names.map((id) => `{"kind":"image","mediaId":"m${id}"}`).join(' ')}`
          const id = message(db, text, ids, agentId)
          for (const one of ids) mine.get(agentId)!.add(one)
          await ended(
            db,
            (await world.engine.startRun(turnOf(db, [id], { agentId, input: text }))).runId,
          )
          const got = imagesOf(world.provider.requests.at(-1)!)
          expect(got.filter((one) => !mine.get(agentId)!.has(one))).toEqual([])
          expect(got).toEqual(expect.arrayContaining(ids))
          if (!deleted) continue
          db.sqlite.prepare('UPDATE messages SET deleted_at = created_at WHERE id = ?').run(id)
          for (const one of ids) mine.get(agentId)!.delete(one)
        }
        expect(world.errors).toEqual([])
      },
    ),
    { numRuns: 25 },
  )
})

test('work handed on brings the picture of the message it goes back to, and a row of another room none', async () => {
  const world = sees()
  const { db } = world
  db.sqlite
    .prepare(
      `INSERT INTO rooms (id, name, kind, lead_agent_id, members, created_at, updated_at, routing)
       VALUES ('team', 'Team', 'room', 'lead', ?, ?, ?, 'exchanges')`,
    )
    .run(JSON.stringify(AGENTS), AT, AT)
  const said = (id: string, roomId: string, image: string) =>
    db.tx((sqlite) =>
      storeMessage(
        sqlite,
        {
          ...{ id, roomId, author: { kind: 'you' as const }, to: ['lead'] },
          parts: [{ kind: 'text', text: 'Build this' }, ...pictures(keep(db, image))],
          ...{ refs: [], streaming: false, createdAt: AT },
        },
        AT,
      ),
    )
  said('asked', 'team', 'm1')
  said('elsewhere', 'direct-builder', 'm2')
  const handed = (chainId: string, parentMessageId = chainId, agentId = 'designer') =>
    db
      .tx((sqlite) =>
        reserveMessageRun(
          sqlite,
          {
            ...{ parentMessageId, roomId: 'team', agentId, chainId, hop: 1 },
            ...{ input: 'Yours.', agents: AGENTS, fromAgentId: 'lead' },
          },
          AT,
        ),
      )
      .slice('reply:'.length)
  const turnId = handed('asked')
  // The list of messages says that there was a picture.
  const turn = MessageRunSchema.parse(
    rows(db, 'SELECT * FROM message_runs WHERE turn_id = ?', turnId)[0],
  )
  const input = jobRunInput(db.sqlite, turn, { coding: false, inProcess: true })
  expect(input).toContain('you: Build this (came with a picture, not shown in this list)')
  // A coding agent gets it as a file, if there is one (decision 271).
  expect(jobRunInput(db.sqlite, turn, { coding: true })).toContain(
    'you: Build this (came with a picture that you don’t have',
  )
  const ask = { agentId: 'designer', input }
  await ended(db, (await world.engine.startRun({ ...ask, turnId })).runId)
  expect(world.provider.requests.map(imagesOf)).toEqual([['m1']])
  // What the giving turn answered beside it is seen too, but no message of another room or of another agent's turn.
  const lead = (parent: string, others: string[], agentId = 'lead') => {
    const reply = db.tx((sqlite) =>
      reserveMessageRun(
        sqlite,
        {
          ...{ parentMessageId: parent, roomId: 'team', agentId, chainId: parent, hop: 0 },
          ...{ input: 'Go', agents: AGENTS, retryNonce: agentId },
        },
        AT,
      ),
    )
    for (const id of [parent, ...others])
      db.sqlite
        .prepare('INSERT INTO turn_messages (turn_id, message_id, input) VALUES (?, ?, ?)')
        .run(reply.slice('reply:'.length), id, 'Go')
    db.tx((sqlite) =>
      storeMessage(
        sqlite,
        {
          ...{ id: reply, roomId: 'team', author: { kind: 'agent' as const, agentId }, to: [] },
          parts: [{ kind: 'text', text: 'Take this.' }],
          ...{ refs: [], streaming: false, createdAt: AT },
        },
        AT,
      ),
    )
    return reply
  }
  said('also', 'team', 'm3')
  said('to-another', 'team', 'm4')
  lead('asked', ['to-another'], 'reviewer')
  let from = lead('asked', ['also', 'elsewhere'])
  for (const agentId of ['designer', 'builder']) {
    const id = handed('asked', from, agentId)
    from = `reply:${id}`
    await ended(db, (await world.engine.startRun({ agentId, input: 'Yours.', turnId: id })).runId)
    expect(imagesOf(world.provider.requests.at(-1)!).slice(-2)).toEqual(['m1', 'm3'])
    expect(imagesOf(world.provider.requests.at(-1)!)).not.toContain('m4')
  }
  // A row that names a message of another room, as no code writes it.
  db.sqlite.prepare("UPDATE message_runs SET chain_id = 'elsewhere' WHERE turn_id = ?").run(turnId)
  const [{ session_id: sessionId }] = rows(db, 'SELECT session_id FROM runs ORDER BY rowid') as [
    { session_id: string },
  ]
  expect(personPictures(db.sqlite, { agentId: 'designer', sessionId }, [turnId]).size).toBe(0)
})

test('a helper works under the turn of its agent and gets none of its pictures', async () => {
  const world = sees()
  const { db } = world
  const turn = turnOf(db, [message(db, 'What?', [keep(db, 'm1')])])
  await ended(db, (await world.engine.startRun(turn)).runId)
  const [run] = rows(db, 'SELECT id, session_id FROM runs')
  const parent = { agentId: 'builder', sessionId: String(run!['session_id']) }
  const child = { agentId: 'builder', sessionId: 'sa_child' }
  db.sqlite
    .prepare(
      `INSERT INTO score_sessions (agent_id, session_id, room_id, job_id, created_at)
       SELECT agent_id, 'sa_child', room_id, job_id, created_at FROM score_sessions`,
    )
    .run()
  db.sqlite
    .prepare(
      `INSERT INTO score_entries (agent_id, session_id, seq, run_id, turn_id, step, role, parts, created_at)
       SELECT agent_id, 'sa_child', seq, run_id, turn_id, step, role, parts, created_at FROM score_entries`,
    )
    .run()
  const has = (session: typeof parent) =>
    liveEntries(db.sqlite, session, 'another', null).entries.some((entry) => entry.pictures)
  expect([has(parent), has(child)]).toEqual([true, false])
  expect(personPictures(db.sqlite, child, [turn.turnId]).size).toBe(0)
})
