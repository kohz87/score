import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, expect, test, vi } from 'vitest'
import { reconcileAgents } from '../../src/domain/agents.ts'
import { allEnded, answer, cards, untilAsked, waiting } from './coding-asks-helpers.ts'
import {
  addAgent,
  coding,
  db,
  ingest,
  makeRoom,
  request,
  runs,
  say,
  setupCodingRuntime,
  workspace,
} from './coding-runtime-helpers.ts'
import { addClaude } from './personal-helpers.ts'

// RT.CC-11: what waits for the person holds up as little as it can, and every chat says what it waits for.
setupCodingRuntime()

const IDS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven'] as const
beforeEach(async () => {
  for (const id of IDS) addClaude(id)
  db.sqlite.prepare("UPDATE coding_agents SET permission = 'workspace-write'").run()
  await reconcileAgents(ingest, await coding.details())
  await makeRoom()
})
const statusOf = (id: string) => runs().find((run) => run.profile === id)?.status
const count = (status: string) => runs().filter((run) => run.status === status).length
const said = () =>
  db.sqlite
    .prepare("SELECT data FROM events WHERE type = 'typing' ORDER BY seq")
    .all()
    .map((row) => JSON.parse(String(row['data'])) as { agentId: string; text: string | null })
    .filter(({ agentId }) => IDS.includes(agentId as (typeof IDS)[number]))
    .map(({ agentId, text }) => [agentId, text])
const until = (check: () => void) => vi.waitFor(check, { timeout: 20_000, interval: 25 })

test('turns that wait for the person hold two places at most, and never are more than six started', async () => {
  for (const [at, id] of IDS.slice(0, 6).entries()) {
    await say(`@${id} [fixture:asks] go`)
    await untilAsked(at + 1)
  }
  // All six wait, and a seventh would make it more than twice the places.
  await say('@seven [fixture:asks] go')
  await until(() => expect(statusOf('seven')).toBe('queued'))
  await until(() =>
    expect(said().at(-1)).toEqual([
      'seven',
      expect.stringMatching(
        /^Waiting for its turn: 3 Claude Code turns run at a time, some waiting for your approval in #/,
      ),
    ]),
  )
  expect(waiting()).toHaveLength(6)
  expect(count('waiting_for_approval')).toBe(6)
  const agents = await coding.details()
  expect(agents.find(({ id }) => id === 'one')?.status).toBe('waiting')
  expect(agents.find(({ id }) => id === 'seven')?.activity).toContain('waiting for your approval')

  await answer(waiting()[0]!.id, 'deny')
  await untilAsked(6)
  await until(() => expect(cards()).toHaveLength(7))
  expect(said().at(-1)).toEqual(['seven', null])
  for (const { id } of waiting()) await answer(id, 'deny')
  await allEnded(7)
}, 90_000)

test('a message in another chat to an agent that waits for the person says so there', async () => {
  await say('@one [fixture:asks] go')
  const [card] = await untilAsked()
  const { name } = db.sqlite.prepare('SELECT name FROM rooms').get() as { name: string }
  await makeRoom()
  await say('@one and this')
  await until(() =>
    expect(said()).toEqual([['one', `Waiting for its turn: waiting for your approval in ${name}`]]),
  )
  await answer(card!.id, 'deny')
  await allEnded(2)
  expect(said().at(-1)).toEqual(['one', null])
  expect(runs().map((run) => run.status)).toEqual(['completed', 'completed'])
})

test('a script that changed after the card came isn’t run, whatever the answer', async () => {
  const script = join(workspace, 'build.sh')
  writeFileSync(script, 'echo one\n')
  await say('@one [fixture:asksscript] go')
  const [card] = await untilAsked()
  expect(card).toMatchObject({ choices: ['once', 'deny'], grant: null })
  expect(card!.description).toContain('“Always for this job” isn’t offered')
  // Nobody is offered it, and nobody can send it.
  expect((await answer(card!.id, 'session')).statusCode).toBeGreaterThanOrEqual(400)
  writeFileSync(script, 'echo two\n')
  await answer(card!.id, 'once')
  await allEnded()
  expect(db.sqlite.prepare('SELECT count(*) AS n FROM coding_allows').get()).toEqual({ n: 0 })
  expect(JSON.stringify(db.sqlite.prepare('SELECT parts FROM messages').all())).toContain(
    'has changed since the person was asked',
  )

  await say('@two [fixture:asksscript] go')
  const [again] = await untilAsked()
  await answer(again!.id, 'once')
  await allEnded(2)
  expect(db.sqlite.prepare('SELECT count(*) AS n FROM coding_allows').get()).toEqual({ n: 1 })
})

test('the settings that decide what is asked, and code behind a key, ask nobody', async () => {
  mkdirSync(join(workspace, '.claude'))
  await say('@one [fixture:askssettings] go')
  await allEnded()
  expect(cards()).toEqual([])
  const texts = JSON.stringify(db.sqlite.prepare('SELECT parts FROM messages').all())
  expect(texts).toContain('Score keeps this from every agent')
  expect(texts).toContain('Part of this call would be hidden')
})

test('“Always” ends after 12 hours and says so; undoing the chat ends it too', async () => {
  await addAgent({ permission: 'workspace-write' })
  await makeRoom()
  await say('@coder [fixture:askstwice] go')
  const [card] = await untilAsked()
  expect(card!.grant).toBe(
    'Exactly this command, in this folder, until the job ends, 12 hours at most',
  )
  await answer(card!.id, 'session')
  await allEnded()
  const grant = db.sqlite.prepare('SELECT * FROM coding_grants').get()!
  expect(Date.parse(String(grant['ends_at'])) - Date.parse(String(grant['created_at']))).toBe(
    12 * 3_600_000,
  )
  const back = (hours: number) =>
    db.sqlite
      .prepare('UPDATE coding_grants SET created_at = ?, ends_at = ? WHERE ended_at IS NULL')
      .run(
        ...[hours, hours - 12].map((ago) => new Date(Date.now() - ago * 3_600_000).toISOString()),
      )
  back(11)
  await say('@coder [fixture:askstwice] go')
  await allEnded(2)
  expect(cards()).toHaveLength(1)
  back(13)
  await say('@coder [fixture:askstwice] go')
  const [next] = await untilAsked()
  // The old one makes room for the new one.
  await answer(next!.id, 'session')
  await allEnded(3)
  expect(cards()).toHaveLength(2)
  const live = () =>
    db.sqlite.prepare('SELECT count(*) AS n FROM coding_grants WHERE ended_at IS NULL').get()
  expect(live()).toEqual({ n: 1 })

  const { room_id: roomId } = db.sqlite.prepare('SELECT room_id FROM message_runs').get()!
  const { id } = db.sqlite
    .prepare("SELECT id FROM messages WHERE author_kind = 'you' ORDER BY rowid DESC LIMIT 1")
    .get()!
  const undone = await request('POST', `/api/rooms/${roomId}/messages/${id}/rewind`, {
    ...{ mode: 'delete', scoreOnly: true },
  })
  expect(undone.statusCode, undone.body).toBeLessThan(300)
  expect(live()).toEqual({ n: 0 })
})
