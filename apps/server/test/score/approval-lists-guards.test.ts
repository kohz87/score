import { expect, test } from 'vitest'
import { all, asksWorld, type AsksWorld } from './asks-helpers.ts'
import { coversNext } from '../../src/runtimes/score/gate-lists.ts'
import { shapeOf } from '../../src/runtimes/score/actions/next-ones.ts'
import { DOCKER } from './gate-helpers.ts'
import { engineSuite } from './engine-helpers.ts'

// Each rule of 0158 by itself, on the database and past all code (decision 228): what is tried here breaks that one rule only.
engineSuite()

function said(w: AsksWorld, sql: string): string {
  try {
    w.db.tx((sqlite) => sqlite.exec(sql))
    return 'taken'
  } catch (error) {
    return String(error)
  }
}
/** A call of a list that was begun, as a broken Score would write it. */
const begin = (requestId: string, card: string) => `
  INSERT INTO score_tool_runs (request_id, run_id, step, call, tool, digest, allowed_by, approval_id, state, started_at)
  SELECT request_id, 'r', 2, 9, 'mcp', digest, 'grant', approval_id, 'started', 'now' FROM approval_list_calls
  WHERE request_id = '${requestId}' AND approval_id = '${card}'`
/** As a press on Score's card that stands for the question in `answered`. */
const confirm = (requestId: string, card: string, round = 1, question = "'q'") =>
  `INSERT INTO server_confirms (request_id, round, approval_id, question_id, at) VALUES ('${requestId}', ${round}, '${card}', ${question}, 'now')`
const again = (requestId: string) =>
  `UPDATE score_tool_runs SET state = 'started', ended_at = NULL WHERE request_id = '${requestId}'`

/** A card with two calls: the first was ticked and has run, the second was left out. */
async function answered(choice: 'once' | 'session' = 'once') {
  const w = await asksWorld()
  await w.find()
  const step = w.trash(1, 2)
  const { id } = await w.card()
  await w.press('once', { ticked: [1] })
  await w.pressGmail(true)
  await step
  w.db.tx((sqlite) => {
    // It keeps an answer as it was given; here an answer is made up.
    sqlite.exec('DROP TRIGGER approvals_score_decided_once')
    sqlite.exec('DELETE FROM server_confirms')
    // As if Gmail's question had been answered for good on another card, and it hadn't asked about these.
    sqlite.exec("DELETE FROM approval_lists WHERE asks = 'server'")
    sqlite.exec('DROP TRIGGER answered_questions_stay')
    sqlite.exec("UPDATE answered_questions SET id = 'q'")
    if (choice === 'session') sqlite.exec("UPDATE approvals SET decision_choice = 'session'")
  })
  return { w, id }
}

test('no call starts on a card where its tick was taken away, with neither yes', async () => {
  for (const choice of ['once', 'session'] as const) {
    const { w, id } = await answered(choice)
    expect(said(w, begin('r:2:2', id))).toContain('nobody allowed this')
  }
})

test('no yes goes out for a call without its tick, even when it was begun', async () => {
  const { w, id } = await answered()
  // The rule before this one is out of the way, so that only the tick is missing.
  expect(said(w, 'DROP TRIGGER approval_lists_start')).toBe('taken')
  expect(said(w, begin('r:2:2', id))).toBe('taken')
  expect(said(w, confirm('r:2:2', id))).toContain('nobody allowed this')
})

test('no yes goes out for a call that isn’t running, for another call, or after the run', async () => {
  const { w, id } = await answered()
  expect(said(w, confirm('r:2:1', id))).toContain('nobody allowed this')
  expect(said(w, again('r:2:1'))).toBe('taken')
  expect(said(w, confirm('r:2:9', id))).toContain('nobody allowed this')
  expect(said(w, "UPDATE runs SET status = 'completed' WHERE id = 'r'")).toBe('taken')
  expect(said(w, confirm('r:2:1', id))).toContain('nobody allowed this')
})

test('one press gives one yes, and what was given can’t be changed', async () => {
  const { w, id } = await answered()
  said(w, again('r:2:1'))
  expect(said(w, confirm('r:2:1', id))).toBe('taken')
  expect(said(w, confirm('r:2:1', id, 1))).toContain('UNIQUE')
  expect(said(w, confirm('r:2:1', id, 2))).toContain('nobody read this')
  expect(said(w, "UPDATE server_confirms SET at = 'x'")).toContain('cannot change')
})

test('no yes goes out on a card that a rule answered, or that was refused', async () => {
  for (const change of [
    "decision_by = 'rule'",
    "decision_choice = 'deny'",
    "closed_reason = 'expired'",
  ]) {
    const { w, id } = await answered()
    said(w, again('r:2:1'))
    expect(said(w, `UPDATE approvals SET ${change} WHERE id = '${id}'`)).toBe('taken')
    expect(said(w, confirm('r:2:1', id))).toContain('nobody allowed this')
  }
})

test('“always for this job” is taken only with every tick', async () => {
  const w = await asksWorld()
  await w.find()
  const step = w.trash(1, 2)
  const card = await w.card()
  await expect(w.answer('session', { ticked: [1] })).rejects.toMatchObject({ status: 400 })
  expect(w.asked()[0]!.status).toBe('pending')
  await w.press('session', { ticked: all(card) })
  await w.pressGmail(true)
  await step
  expect(w.gmail.trashed).toEqual(w.ids.slice(0, 2))
  // The next one asks nobody at Score, and what Gmail asks about it is still for the person.
  const later = w.trash(3)
  expect((await w.card()).list!.asks).toBe('server')
  await w.press('deny')
  await later
})

test('“the next ones” is asked anew for each: another value beside the thing gets a card', async () => {
  const w = await asksWorld()
  await w.find()
  for (const next of [false, true]) {
    const step = w.step(['trash_thread', { threadId: w.ids[next ? 1 : 0], mode: 'list' }])
    await w.card()
    await w.press('once', { next })
    await w.pressGmail()
    await step
  }
  for (const more of [{ mode: 'delete' }, { mode: 'list', to: 'a@b.example' }]) {
    const step = w.step(['trash_thread', { threadId: w.ids[2], ...more }])
    const card = await w.card()
    expect(card.list!.asks).toBe('score')
    // The card says so without being opened.
    expect(card.list!.calls[0]!.args).toEqual(
      Object.entries(more).map(([name, value]) => ({ name, value })),
    )
    await w.press('deny')
    await step
  }
  expect(w.gmail.trashed).toEqual(w.ids.slice(0, 2))
})

test('a tool that “the next ones” is never offered for isn’t covered by a row that says so', async () => {
  const { w, id } = await answered()
  const args = { threadId: w.ids[4] }
  // It holds a card as it was asked; here a card is made up.
  expect(said(w, 'DROP TRIGGER approval_lists_as_asked')).toBe('taken')
  const covered = (name: string) => {
    w.db.tx((sqlite) =>
      sqlite
        .prepare(
          `UPDATE approval_lists SET tool_name = ?, next_shape = ?, next_max = 5, next_left = 5 WHERE approval_id = ?`,
        )
        .run(name, shapeOf(args), id),
    )
    const { tool_digest: toolDigest } = w.sqlite
      .prepare('SELECT tool_digest FROM approval_lists')
      .get() as { tool_digest: string }
    const address = 'https://gmailmcp.googleapis.com/mcp/v1'
    return coversNext(w.sqlite, {
      ...{ requestId: 'r:3:1', runId: 'r', step: 3, call: 1, agentId: 'builder', place: DOCKER },
      ...{ sessionId: 's', jobId: 'j' },
      checked: { tool: 'mcp', serverId: 'gmail', address, name, toolDigest, args },
    })
  }
  expect(covered('trash_thread')).toBe(id)
  expect(covered('delete_thread')).toBeNull()
  expect(covered('send_message')).toBeNull()
})

const KEEP = (card: string, answer = '{"approval_choice":"ALLOW_ONCE"}') => `
  INSERT INTO answered_questions (id, server_id, tool_name, tool_digest, words, answer, approval_id, at)
  SELECT 'made up', server_id, tool_name, tool_digest, '[]', '${answer}', approval_id, 'now' FROM approval_lists WHERE approval_id = '${card}'`

test('nothing is answered for good without a tick on a card that a person allowed', async () => {
  const w = await asksWorld()
  await w.find()
  const step = w.trash(1)
  const mine = await w.card()
  await w.press('once')
  const theirs = await w.card()
  // While it waits, and after a yes without the tick.
  expect(said(w, KEEP(theirs.id))).toContain('no person answered this')
  await w.pressGmail()
  await step
  for (const { id } of [mine, theirs])
    expect(said(w, KEEP(id))).toContain('no person answered this')
  expect(w.answered()).toEqual([])
})

test('with the tick only the yes for this once that was pressed is kept, and it can’t be changed', async () => {
  const w = await asksWorld()
  await w.find()
  const step = w.trash(1)
  await w.card()
  await w.press('once')
  const { id } = await w.pressGmail(true)
  await step
  for (const answer of ['{"approval_choice":"ALLOW_TOOL_ALWAYS"}', '{}', '{"a":"ALLOW_ONCE"}'])
    expect(said(w, KEEP(id, answer))).toContain('no person answered this')
  expect(said(w, "UPDATE answered_questions SET words = '[]'")).toContain('cannot change')
  expect(said(w, KEEP(id))).toBe('taken')
  for (const change of [
    "decision_by = 'rule'",
    "decision_choice = 'deny'",
    "closed_reason = 'x'",
  ]) {
    said(w, "DELETE FROM answered_questions WHERE id = 'made up'")
    said(w, 'DROP TRIGGER approvals_score_decided_once')
    said(w, `UPDATE approvals SET ${change} WHERE id = '${id}'`)
    expect(said(w, KEEP(id))).toContain('no person answered this')
  }
})

test('a press on Score’s card needs a kept question, and none after a card with the server’s words', async () => {
  const { w, id } = await answered()
  said(w, again('r:2:1'))
  expect(said(w, confirm('r:2:1', id, 1, 'NULL'))).toContain('nobody read this')
  expect(said(w, confirm('r:2:1', id, 1, "'another'"))).toContain('nobody read this')
  expect(said(w, confirm('r:2:1', id, 2))).toContain('nobody read this')
  expect(said(w, confirm('r:2:1', id))).toBe('taken')

  const other = await asksWorld()
  await other.find()
  const step = other.trash(1)
  const mine = await other.card()
  await other.press('once')
  await other.pressGmail(true)
  await step
  said(other, 'DELETE FROM server_confirms')
  said(other, again('r:2:1'))
  const kept = `'${String(other.answered()[0]!['id'])}'`
  expect(said(other, confirm('r:2:1', mine.id, 1, kept))).toContain('nobody read this')
})

test('a card of Score can’t be written over as one of the server with a tick, and nothing is kept from it', async () => {
  const w = await asksWorld()
  await w.find()
  const step = w.trash(1)
  const { id } = await w.card()
  const forged = (more: string, values: string) => `
    INSERT OR REPLACE INTO approval_lists (approval_id, run_id, asks, server_id, server_label, tool_name, tool_digest, ${more})
    SELECT approval_id, run_id, 'server', server_id, server_label, tool_name, tool_digest, ${values}
    FROM approval_lists WHERE approval_id = '${id}'`
  const ticked = forged(
    'form, open_places, answer, remember',
    `'[]', '[]', '{"approval_choice":"ALLOW_ONCE"}', 1`,
  )
  const refused = 'a card begins unanswered'
  // Not while it waits, also without an answer, and not after it.
  expect(said(w, ticked)).toContain(refused)
  expect(said(w, forged('form', "'[]'"))).toContain(refused)
  await w.press('once')
  await w.pressGmail()
  await step
  expect(said(w, ticked)).toContain(refused)
  expect(said(w, KEEP(id))).toContain('no person answered this')
  // Nor as a new row of a card that lost its own: each part by itself.
  const row = `'${id}', 'r', 'gmail', 'Gmail', 'trash_thread', 'd'`
  const into = 'approval_id, run_id, server_id, server_label, tool_name, tool_digest, asks'
  said(w, `DELETE FROM approval_lists WHERE approval_id = '${id}'`)
  const fresh = `INSERT INTO approval_lists (${into}) VALUES (${row}, 'score')`
  expect(said(w, fresh)).toContain(refused)
  said(w, 'DROP TRIGGER approvals_score_decided_once')
  expect(said(w, `UPDATE approvals SET phase = 'human_pending' WHERE id = '${id}'`)).toBe('taken')
  for (const [more, values] of [
    ['form, open_places, answer', `'server', '[]', '[]', '{}'`],
    ['form, open_places, answer, remember', `'server', '[]', '[]', '{}', 1`],
    ['next_shape, next_max, next_left', `'score', 'x', 5, 5`],
  ])
    expect(said(w, `INSERT INTO approval_lists (${into}, ${more}) VALUES (${row}, ${values})`)).toContain(refused) // prettier-ignore
  expect(said(w, fresh)).toBe('taken')
})

test('nothing of a card changes once it is answered, and what it asked never does', async () => {
  const w = await asksWorld()
  await w.find()
  const step = w.trash(1)
  await w.card()
  const change = (set: string) => said(w, `UPDATE approval_lists SET ${set}`)
  for (const set of ["tool_name = 'x'", "server_label = 'x'", "tool_digest = 'x'", "run_id = 'x'"])
    expect(change(set)).toContain('cannot change')
  await w.press('once')
  await w.pressGmail()
  await step
  const theirs = "WHERE asks = 'server'"
  for (const set of [
    ...["form = '{}'", 'remember = 1', `answer = '{"approval_choice":"ALLOW_TOOL_ALWAYS"}'`],
    ...['answer = NULL', "open_places = '[]'"],
  ])
    expect(change(`${set} ${theirs}`)).toContain('cannot change')
  expect(change("next_shape = 'x', next_max = 5, next_left = 5 WHERE asks = 'score'")).toContain(
    'cannot change',
  )
})
