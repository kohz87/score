import { expect, test } from 'vitest'
import { migrate } from '../../src/db/migrate.ts'
import { answerCommand } from '../../src/telegram/commands.ts'
import { fileReader } from '../../src/telegram/files.ts'
import { putOutbox } from '../../src/telegram/outbox.ts'
import { botOf } from '../../src/telegram/store.ts'
import { UNREAD } from '../../src/telegram/work.ts'
import type { AgentWorkspaces } from '../../src/workspace/agent-workspace.ts'
import { migrationDir, open } from '../db-helpers.ts'
import { World } from './world.ts'

// What leaves for Telegram and what doesn't: the findings of the review of RT.U5-2 that need no whole server.

const ME = { id: 4711, name: 'Sam' }
async function linked(): Promise<World> {
  const db = open()
  migrate(db, migrationDir)
  const world = new World(db)
  await world.link(ME)
  world.now += 2000
  return world
}
const texts = (world: World) => world.telegram.sent.map(({ text }) => text)

test('an answer leaves without the block by which the agent hands work on', async () => {
  const world = await linked()
  world.telegram.write(ME, 'you\n\n```score-action\n{"action":"approve","note":"Good."}\n```')
  await world.settle()
  expect(texts(world).some((text) => text.endsWith('Answer to you'))).toBe(true)
  expect(texts(world).join('\n')).not.toMatch(/score-action|approve/)
  await world.service.stop()
})

test('switched off, a question that waits to be sent becomes the plain line, and one that is there loses its buttons', async () => {
  const world = await linked()
  world.approvalsOn(true)
  const first = world.ask()
  await world.settle()
  const card = world.telegram.sent.find(({ pre }) => pre === `rm -rf ${first}`)!
  const [approve] = card.buttons
  expect(card.buttons).toHaveLength(2)
  // Telegram wants a pause of 30 s: the second one waits in the line.
  world.telegram.before = () => ({ status: 429, body: { ok: false, parameters: { retry_after: 30 } } })
  const second = world.ask()
  await world.go(2)
  expect(texts(world).join('\n')).not.toContain(second)
  world.approvalsOn(false)
  world.telegram.before = () => undefined
  world.now += 60_000
  await world.settle()
  expect(texts(world).join('\n')).not.toContain(second)
  expect(texts(world).at(-1)).toMatch(/waits for your approval.* Open Score to answer\.$/)
  const after = world.telegram.sent.find(({ id }) => id === card.id)!
  expect(after).toMatchObject({ edited: true, buttons: [] })
  expect(after.text).not.toContain(first)
  // Its old button decides nothing.
  world.telegram.press(ME, card.id, approve!.data)
  await world.settle()
  expect(world.decisions.size).toBe(0)
  await world.service.stop()
}) // prettier-ignore

test('switched off while a question is on its way there: it is taken back at once', async () => {
  const world = await linked()
  world.approvalsOn(true)
  const id = world.ask()
  // The person turns it off between Score's sending and Telegram's answer.
  world.telegram.before = ({ params }) => {
    if (JSON.stringify(params['reply_markup'] ?? '').includes('Approve')) world.approvalsOn(false)
    return undefined
  }
  await world.settle()
  const card = world.telegram.sent.at(-1)!
  expect(card).toMatchObject({ edited: true, buttons: [] })
  expect(card.text).not.toContain(id)
  await world.service.stop()
})

test('a video, voice message or music with a caption starts nothing, and a line says that Score can’t read it', async () => {
  const world = await linked()
  for (const kind of ['video', 'voice', 'audio', 'animation', 'video_note'])
    world.telegram.write(ME, null, { more: { caption: 'About this', [kind]: { file_id: 'v' } } })
  await world.settle()
  expect(texts(world).filter((text) => text === UNREAD)).toHaveLength(5)
  expect(world.posted).toEqual([])
  await world.service.stop()
})

test('Start without the link: the bot says nothing, and the card learns of it while a code counts', async () => {
  const db = open()
  migrate(db, migrationDir)
  const world = new World(db)
  world.code()
  for (const text of ['Hello', '/starting']) world.telegram.write(ME, text)
  await world.service.poll(0)
  expect(world.bot!.bareStart).toBe(false)
  world.telegram.write(ME, '/start')
  await world.settle()
  expect(world.bot!.bareStart).toBe(true)
  expect(texts(world)).toEqual([])
  // A new code begins anew.
  world.code()
  expect(world.bot!.bareStart).toBe(false)
  await world.service.stop()
})

test('of a blocked task goes no title, of a done one it does', async () => {
  const world = await linked()
  world.db.sqlite.prepare("UPDATE telegram_bot SET send = 'done'").run()
  const { sqlite } = world.db
  const columns = sqlite.prepare('PRAGMA table_info(score_tasks)').all() as { name: string; type: string; notnull: number; dflt_value: unknown }[]
  const given: Record<string, string | number> = { room_id: 'room-1', assignee: 'helper', updated_at: world.iso(), created_at: world.iso() }
  for (const [id, status] of [['st_1', 'blocked'], ['st_2', 'done']] as const) {
    const row: Record<string, string | number> = { ...given, id, status, title: `Secret plan ${id}`, n: Number(id.slice(3)), origin: 'person', created_by: 'you', ...(status === 'done' ? { completed_at: world.iso() } : {}) }
    const used = columns.filter(({ name, notnull, dflt_value: preset }) => name in row || (notnull === 1 && preset === null))
    sqlite
      .prepare(`INSERT INTO score_tasks (${used.map(({ name }) => name).join()}) VALUES (${used.map(() => '?').join()})`)
      .run(...used.map(({ name, type }) => row[name] ?? (type === 'INTEGER' ? 1 : '[]')))
  }
  await world.settle()
  const said = texts(world).join('\n')
  expect(said).toContain('waits for you')
  expect(said).toContain('Secret plan st_2')
  expect(said).not.toContain('Secret plan st_1')
  expect(answerCommand(sqlite, botOf(sqlite)!, 'status', world.now).text).not.toContain('Secret plan st_1')
  await world.service.stop()
}) // prettier-ignore

test('a file goes with commit hashes and account numbers in it, and stays behind with a key in it', async () => {
  const read = (bytes: Buffer) =>
    fileReader({
      media: { read: () => ({ bytes, contentType: 'text/plain' }) as never },
      workspaces: {} as AgentWorkspaces,
      projects: false,
    })({ kind: 'file', name: 'note.txt', from: { mediaId: 'm' } })
  const plain = Buffer.from(
    'Fixed in 634a0964e0c1f2b3a4958677564534231201f0e9\nIBAN;DE89370400440532013000\nOrder 2026A0007781B4423\n',
  )
  expect(await read(plain)).toEqual({ name: 'note.txt', bytes: plain })
  for (const key of [`sk-ant-api03-${'aB3x'.repeat(12)}`, `API_KEY=${'q7Zp'.repeat(8)}`])
    expect(await read(Buffer.from(`Use this:\n${key}\n`))).toBe(
      'The file “note.txt” holds something that looks like a key, so it stays in Score.',
    )
})

test('the answer to /stop goes before a hundred messages that wait to be sent', async () => {
  const world = await linked()
  world.db.tx((sqlite) => {
    for (let n = 0; n < 100; n += 1)
      putOutbox(sqlite, { origin: `w${n}`, body: { kind: 'text', text: `Waits ${n}` } }, world.iso())
  })
  world.telegram.write(ME, '/stop')
  await world.go(2)
  expect(texts(world).slice(1)).toContain('Nothing runs in #one.')
  await world.service.stop()
}) // prettier-ignore
