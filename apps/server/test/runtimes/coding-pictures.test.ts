import type { Message } from '@score/contract'
import fc from 'fast-check'
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { expect, test, vi } from 'vitest'
import { messageFromRow } from '../../src/domain/rooms.ts'
import { isStill } from '../../src/domain/turn-pictures.ts'
import { imageArgs } from '../../src/runtimes/coding/codex-driver.ts'
import type { DriverRunOptions } from '../../src/runtimes/coding/types.ts'
import { folderKey } from '../../src/workspace/agent-workspace.ts'
import { gitIn } from '../code/git/helpers.ts'
import { insertRow } from '../db-helpers.ts'
import {
  addAgent,
  app,
  calls,
  db,
  dir,
  finished,
  launches,
  makeRoom,
  replies,
  request,
  roomId,
  runs,
  setupCodingRuntime,
  workspace,
} from './coding-runtime-helpers.ts'

// NEW AP-1: the person's pictures reach Claude Code and Codex as files (decision 271).

setupCodingRuntime()

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0])
const picture = (text: string, head = PNG) => {
  const bytes = Buffer.concat([head, Buffer.from(text)])
  return { bytes, mediaId: app.media!.store(bytes).mediaId }
}
type Attached = { mediaId: string; name?: string }
async function send(text: string, attachments: Attached[], more: object = {}) {
  const sent = await request('POST', `/api/rooms/${roomId}/messages`, {
    ...{ text, attachments, to: ['coder'] },
    ...more,
  })
  expect(sent.statusCode, sent.body).toBe(200)
  return sent.json() as { message: Message; notices?: string[] }
}
async function roomIn(folder: string | null, agent: Record<string, unknown> = {}) {
  await addAgent(agent)
  await makeRoom()
  if (folder !== null) await worksIn(folder)
}
async function worksIn(name: string): Promise<string> {
  const path = join(dir, name)
  if (!existsSync(path)) mkdirSync(path)
  const { id } = (await request('POST', '/api/workspaces', { name, path })).json()
  await request('PUT', `/api/rooms/${roomId}/workspace`, { workspaceId: id })
  return path
}
const told = () =>
  [
    ...calls()
      .at(-1)!
      .prompt.matchAll(/^Attached picture: (.+)$/gm),
  ].map((found) => found[1]!)
const textOf = (message: Message | undefined) =>
  message?.parts.flatMap((part) => (part.kind === 'text' ? [part.text] : [])).at(-1)
const stored = (id: string) =>
  messageFromRow(db.sqlite.prepare('SELECT * FROM messages WHERE id = ?').get(id))
const lose = (mediaId: string) => {
  const { sha256 } = app.media!.read(mediaId)!
  rmSync(join(app.media!.dir, sha256))
}

test('pictures lie in the folder of the turn, are told in full and in order, and Git doesn’t see them', async () => {
  await roomIn(null)
  const project = join(dir, 'project')
  mkdirSync(project)
  gitIn(project, ['init', '-q', '-b', 'main'])
  gitIn(project, ['commit', '-q', '--allow-empty', '-m', 'First'])
  await worksIn('project')
  // The first is a JPEG under a wrong name, the second was pasted without one.
  const [a, b, c] = [picture('a', JPG), picture('b'), picture('c')]
  const { message, notices } = await send('Look', [
    { mediaId: a.mediaId, name: 'screen.png' },
    { mediaId: b.mediaId },
    { mediaId: c.mediaId, name: 'screen.png' },
  ])
  await finished()
  expect(notices).toBeUndefined()
  expect(calls().at(-1)!.cwd).toBe(project)
  const files = told()
  expect(files.map((path) => path.split('/').pop())).toEqual(['screen.jpg', 'picture-2.png', 'screen.png']) // prettier-ignore
  expect(files.map((path) => readFileSync(path))).toEqual([a.bytes, b.bytes, c.bytes])
  for (const path of files) expect(path.startsWith(`${project}/attachments/`)).toBe(true)
  expect(calls().at(-1)!.prompt).toContain(
    'Open each of these files and look at it before you answer',
  )
  expect(existsSync(join(workspace, 'attachments'))).toBe(false)
  expect(gitIn(project, ['status', '--porcelain', '--untracked-files=all'])).toBe('')
  expect(message.parts.at(-1)).toMatchObject({
    kind: 'image',
    saved: [{ agentId: 'coder', folder: folderKey(project) }],
  })
  expect(textOf(replies().at(-1))).not.toContain('didn’t get')
})

test('a message of pictures only is answered, also in the agent’s own folder', async () => {
  await roomIn(null)
  await send('', [{ mediaId: picture('a').mediaId }])
  await finished()
  expect(runs()[0]!.status).toBe('completed')
  expect(told()).toHaveLength(1)
  expect(dirname(dirname(told()[0]!))).toBe(join(workspace, 'attachments'))
})

test('a picture that Score lost is named with the reason, and alone it starts nothing', async () => {
  await roomIn(null)
  const [here, gone] = [picture('here'), picture('gone')]
  lose(gone.mediaId)
  const pictures = [
    { mediaId: here.mediaId, name: 'here.png' },
    { mediaId: gone.mediaId, name: 'gone.png' },
  ]
  const { notices } = await send('', pictures)
  expect(notices).toEqual(['gone.png was not saved for @coder: Score no longer has it'])
  await finished()
  expect(told()).toHaveLength(1)
  expect(calls().at(-1)!.prompt).toContain('could not be saved to your workspace): gone.png')
  const missed = 'The agent didn’t get the picture “gone.png”: Score no longer has it.'
  expect(textOf(replies().at(-1))).toBe(missed)
  const before = launches
  await send('', [pictures[1]!])
  await vi.waitFor(() =>
    expect(replies().map(textOf)).toContain(
      `${missed} Your message has nothing else in it, so nothing was started.`,
    ),
  )
  expect(launches).toBe(before)
})

test('a file that goes while the message waits is named to the agent and the person, and Codex isn’t given it', async () => {
  await roomIn('project', { runtime: 'codex' })
  expect((await request('POST', '/api/agents/coder/pause', {})).statusCode).toBe(200)
  const names = ['stays.png', 'goes.png']
  const { message } = await send('Look', names.map((name) => ({ mediaId: picture(name).mediaId, name }))) // prettier-ignore
  const saved = message.parts.flatMap((part) => (part.kind === 'image' ? (part.saved ?? []) : []))
  rmSync(join(dir, 'project', saved[1]!.path))
  expect((await request('POST', '/api/agents/coder/resume', {})).statusCode).toBe(200)
  await finished()
  const { args, prompt } = calls().at(-1)!
  expect(args.filter((arg) => arg.startsWith('--image'))).toEqual([`--image=${join(dir, 'project', saved[0]!.path)}`]) // prettier-ignore
  expect(prompt).toContain('[Score: no longer there: “goes.png”.')
  expect(textOf(replies().at(-1))).toBe('The agent didn’t get the picture “goes.png”: its file isn’t there any more.') // prettier-ignore
})

test('a link in place of the folder is not followed: nothing lands outside, and the person hears of it', async () => {
  await roomIn('project')
  const outside = join(dir, 'outside')
  mkdirSync(outside)
  symlinkSync(outside, join(dir, 'project', 'attachments'))
  await send('Look', [{ mediaId: picture('a').mediaId, name: 'a.png' }])
  await finished()
  expect(existsSync(join(outside, new Date().toISOString().slice(0, 10)))).toBe(false)
  expect(told()).toEqual([])
  expect(textOf(replies().at(-1))).toMatch(/^The agent didn’t get the picture “a\.png”: /)
})

test('Try another gives the pictures of a message from before this, and where the room works now', async () => {
  await roomIn('project')
  const one = picture('a')
  const { message } = await send('Look', [{ mediaId: one.mediaId, name: 'a.png' }])
  await finished()
  const again = async (count: number) => {
    const reply = replies().at(-1)!
    const answer = await request('POST', `/api/rooms/${roomId}/messages/${reply.id}/retry`, {
      another: true,
    })
    expect(answer.statusCode, answer.body).toBe(202)
    await finished(count)
  }
  await again(2)
  expect(new Set(told()).size).toBe(1)
  // As stored by a Score that gave none.
  const parts = [
    { kind: 'text', text: 'Look' },
    { kind: 'image', mediaId: one.mediaId },
  ]
  db.sqlite.prepare('UPDATE messages SET parts = ? WHERE id = ?').run(JSON.stringify(parts), message.id) // prettier-ignore
  db.sqlite.exec("UPDATE message_runs SET input = 'Look'")
  const other = await worksIn('other')
  await again(3)
  expect(calls().at(-1)!.cwd).toBe(other)
  expect(told()).toHaveLength(1)
  expect(told()[0]!.startsWith(`${other}/attachments/`)).toBe(true)
  expect(readFileSync(told()[0]!)).toEqual(one.bytes)
  expect(stored(message.id).parts).toMatchObject([{}, { saved: [{ folder: folderKey(other) }] }])
  expect(textOf(replies().at(-1))).not.toContain('didn’t get')
})

test('an agent that is added to the room by the message gets its pictures too', async () => {
  await roomIn('project')
  db.sqlite.prepare('UPDATE rooms SET members = \'["lead"]\' WHERE id = ?').run(roomId)
  const { message } = await send('@coder look', [{ mediaId: picture('a').mediaId }], { to: [] })
  const added = await request('POST', `/api/rooms/${roomId}/messages/${message.id}/add`, {
    agentId: 'coder',
  })
  expect(added.statusCode, added.body).toBe(200)
  await finished()
  expect(told()).toHaveLength(1)
  expect(isStill(told()[0]!)).toBe(true)
  expect(textOf(replies().at(-1))).not.toContain('didn’t get')
})

test('of an earlier message the agent is told where its picture is, or that it has none', async () => {
  await roomIn('project')
  const defaultJob = db.sqlite.prepare('SELECT id FROM jobs WHERE room_id = ? AND is_default = 1').get(roomId)! // prettier-ignore
  const now = '2026-01-01T00:00:00.000Z'
  insertRow(db.sqlite, 'messages', {
    ...{ id: 'old', room_id: roomId, author_kind: 'you', to: '[]', refs: '[]', streaming: 0 },
    parts: JSON.stringify([
      { kind: 'text', text: 'From before' },
      { kind: 'image', mediaId: 'x' },
    ]),
    ...{ created_at: now, updated_at: now },
    job_id: String(defaultJob['id']),
  })
  await send('Look', [{ mediaId: picture('a').mediaId, name: 'a.png' }])
  await finished()
  expect(calls().at(-1)!.prompt).toContain(
    'you: From before (came with a picture that you don’t have: the person can attach it again)',
  )
  const [file] = told()
  mkdirSync(join(dir, 'second'))
  await addAgent({ id: 'second', name: 'Second', workspace: join(dir, 'second') })
  db.sqlite.prepare('UPDATE rooms SET members = ? WHERE id = ?').run('["lead","coder","second"]', roomId) // prettier-ignore
  await send('And you?', [], { to: ['second'] })
  await finished(2)
  expect(calls().at(-1)!.prompt).toContain(`you: Look (came with pictures in ${file})`)
})

test('AP-i4: a path with a comma, which Codex would cut in two, is only named in the prompt', async () => {
  await roomIn('one, two', { runtime: 'codex' })
  await send('Look', [{ mediaId: picture('a').mediaId }])
  await finished()
  expect(told()).toHaveLength(1)
  expect(calls().at(-1)!.args.join(' ')).not.toContain('--image')
})

test('Codex gets them with its own option, first and resumed, and the prompt sign stays the last word', async () => {
  await roomIn('project', { runtime: 'codex' })
  for (const n of [1, 2]) {
    await send('Look', [
      { mediaId: picture(`a${n}`).mediaId },
      { mediaId: picture(`b${n}`).mediaId },
    ])
    await finished(n)
    const { args } = calls().at(-1)!
    expect(args.filter((arg) => arg.startsWith('--image'))).toEqual(told().map((path) => `--image=${path}`)) // prettier-ignore
    expect(args.includes('resume')).toBe(n === 2)
    expect(args.at(-1)).toBe('-')
    expect(args[args.findLastIndex((arg) => arg.startsWith('--image')) + 1]).toMatch(/^--/)
  }
})

test('AP-i1, AP-i2, AP-i3: every picture is given or named as not given, in the folder of the turn, unseen by Git', async () => {
  const project = join(dir, 'project')
  mkdirSync(project)
  gitIn(project, ['init', '-q', '-b', 'main'])
  await roomIn('project')
  let count = 0
  await fc.assert(
    fc.asyncProperty(
      fc.array(fc.record({ lost: fc.boolean(), name: fc.option(fc.string({ maxLength: 40 })) }), {
        minLength: 1,
        maxLength: 4,
      }),
      fc.boolean(),
      async (wanted, hasText) => {
        count++
        const made = wanted.map((one, at) => ({ ...one, ...picture(`${count}-${at}`) }))
        for (const { lost, mediaId } of made) if (lost) lose(mediaId)
        const { message } = await send(
          hasText ? 'Look' : '',
          made.map(({ mediaId, name }) => ({ mediaId, ...(name ? { name } : {}) })),
        )
        const given = made.filter(({ lost }) => !lost)
        const starts = hasText || given.length > 0
        let reply: Message | undefined
        await vi.waitFor(
          () => {
            const run = db.sqlite.prepare("SELECT message_id FROM message_runs WHERE parent_message_id = ? AND state IN ('completed', 'failed')").get(message.id) // prettier-ignore
            expect(run).toBeDefined()
            reply = replies().find(({ id }) => id === run!['message_id'])
          },
          { timeout: 20_000, interval: 20 },
        )
        if (starts) expect(told().map((path) => readFileSync(path))).toEqual(given.map(({ bytes }) => bytes)) // prettier-ignore
        for (const path of starts ? told() : []) expect(path.startsWith(`${project}/attachments/`)).toBe(true) // prettier-ignore
        expect(gitIn(project, ['status', '--porcelain', '--untracked-files=all'])).toBe('')
        const said = textOf(reply)!.match(/didn’t get the picture “/g) ?? []
        expect(said).toHaveLength(made.length - given.length)
      },
    ),
    { numRuns: 15 },
  )
}, 120_000)

test('AP-i4: whatever the paths, each word for Codex is one option with one whole path', () => {
  fc.assert(
    fc.property(fc.array(fc.string({ maxLength: 30 })), (pictures) => {
      const args = imageArgs({ pictures } as unknown as DriverRunOptions)
      const whole = pictures.filter((path) => !path.includes(','))
      expect(args).toEqual(whole.map((path) => `--image=${path}`))
    }),
  )
})
