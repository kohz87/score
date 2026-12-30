import fc from 'fast-check'
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { expect, test, vi } from 'vitest'
import { isStill } from '../../src/domain/turn-pictures.ts'
import { imageArgs } from '../../src/runtimes/coding/codex-driver.ts'
import type { DriverRunOptions } from '../../src/runtimes/coding/types.ts'
import { folderKey } from '../../src/workspace/agent-workspace.ts'
import { gitIn } from '../code/git/helpers.ts'
import { insertRow } from '../db-helpers.ts'
import {
  addAgent,
  calls,
  db,
  dir,
  finished,
  launches,
  replies,
  request,
  roomId,
  runs,
  setupCodingRuntime,
  workspace,
} from './coding-runtime-helpers.ts'
import {
  JPG,
  lose,
  picture,
  roomIn,
  send,
  stored,
  textOf,
  told,
  worksIn,
} from './picture-helpers.ts'

// NEW AP-1: the person's pictures reach Claude Code and Codex as files (decision 271).

setupCodingRuntime()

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
    'Open each of these files that is a picture and look at it before you answer',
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

test('a file that goes while the message waits is saved again; without Score’s copy it is named to the agent and the person', async () => {
  await roomIn('project', { runtime: 'codex' })
  expect((await request('POST', '/api/agents/coder/pause', {})).statusCode).toBe(200)
  const names = ['stays.png', 'back.png', 'goes.png']
  const made = names.map((name) => ({ mediaId: picture(name).mediaId, name }))
  const { message } = await send('Look', made)
  const saved = message.parts.flatMap((part) => (part.kind === 'image' ? (part.saved ?? []) : []))
  for (const { path } of saved.slice(1)) rmSync(join(dir, 'project', path))
  lose(made[2]!.mediaId)
  expect((await request('POST', '/api/agents/coder/resume', {})).statusCode).toBe(200)
  await finished()
  const { args, prompt } = calls().at(-1)!
  expect(args.filter((arg) => arg.startsWith('--image'))).toEqual(saved.slice(0, 2).map(({ path }) => `--image=${join(dir, 'project', path)}`)) // prettier-ignore
  expect(told()).toHaveLength(2)
  expect(prompt).toContain('Attached picture (could not be saved to your workspace): goes.png')
  expect(textOf(replies().at(-1))).toBe('The agent didn’t get the picture “goes.png”: Score no longer has it.') // prettier-ignore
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

test('AP-i4: whatever the paths, each word for Codex is one option with one whole path', () => {
  fc.assert(
    fc.property(fc.array(fc.string({ maxLength: 30 })), (pictures) => {
      const args = imageArgs({ pictures } as unknown as DriverRunOptions)
      const whole = pictures.filter((path) => !path.includes(','))
      expect(args).toEqual(whole.map((path) => `--image=${path}`))
    }),
  )
})
