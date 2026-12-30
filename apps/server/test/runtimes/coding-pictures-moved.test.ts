import fc from 'fast-check'
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs'
import { basename, join } from 'node:path'
import { expect, test, vi } from 'vitest'
import { gitIn } from '../code/git/helpers.ts'
import { app, calls, db, dir, finished, launches, log, replies, request, roomId, setupCodingRuntime, workspace } from './coding-runtime-helpers.ts' // prettier-ignore
import { lose, picture, roomIn, send, textOf, told, toldIn, worksIn } from './picture-helpers.ts'

// NEW AP-3 to AP-7: the files of a message whose turn works elsewhere than was thought as it was written, or is tried again.

setupCodingRuntime()

const NOTE = 'Open each of these files'
const pause = () => request('POST', '/api/agents/coder/pause', {})
const resume = () => request('POST', '/api/agents/coder/resume', {})
const retryLast = (body: object) =>
  request('POST', `/api/rooms/${roomId}/messages/${replies().at(-1)!.id}/retry`, body)

test.each(['Look', ''])(
  'AP-3: the room moves while “%s” with a picture waits: it lies and is named where the turn works',
  async (text) => {
    await roomIn('project', { runtime: 'codex' })
    await pause()
    const one = picture('a')
    await send(text, [{ mediaId: one.mediaId, name: 'a.png' }])
    const other = await worksIn('other')
    await resume()
    await finished()
    const { cwd, args, prompt } = calls().at(-1)!
    expect(cwd).toBe(other)
    expect(told()).toHaveLength(1)
    expect(told()[0]!.startsWith(`${other}/attachments/`)).toBe(true)
    expect(readFileSync(told()[0]!)).toEqual(one.bytes)
    expect(args).toContain(`--image=${told()[0]}`)
    expect(prompt).not.toContain(join(dir, 'project'))
    expect(textOf(replies().at(-1))).not.toContain('didn’t get')
  },
)

test('AP-3: what can’t be saved there is not named as a file, and the person reads why', async () => {
  await roomIn('project', { runtime: 'codex' })
  await pause()
  await send('Look', [{ mediaId: picture('a').mediaId, name: 'a.png' }])
  const other = await worksIn('other')
  mkdirSync(join(dir, 'outside'))
  symlinkSync(join(dir, 'outside'), join(other, 'attachments'))
  await resume()
  await finished()
  const { prompt, args } = calls().at(-1)!
  expect(told()).toEqual([])
  expect(prompt).not.toContain(NOTE)
  expect(prompt).toContain('Attached picture (could not be saved to your workspace): a.png')
  expect(args.join(' ')).not.toContain('--image')
  expect(textOf(replies().at(-1))).toMatch(/^The agent didn’t get the picture “a\.png”: (?!Score couldn’t save)/) // prettier-ignore
})

test('AP-3: a document moves along too', async () => {
  await roomIn('project')
  await pause()
  const pdf = Buffer.from('%PDF-1.4 made up %%EOF')
  const plan = app.media!.store(pdf, 'application/pdf', 'plan.pdf')
  const files = [{ mediaId: plan.mediaId, name: 'plan.pdf' }, { mediaId: picture('a').mediaId }]
  await send('Read', files)
  const other = await worksIn('other')
  await resume()
  await finished()
  const { prompt } = calls().at(-1)!
  const path = /^Attached: (.+)$/m.exec(prompt)![1]!
  expect(path.startsWith(`${other}/attachments/`)).toBe(true)
  expect(readFileSync(path)).toEqual(pdf)
  expect(prompt.indexOf('Attached: ')).toBeLessThan(prompt.indexOf('Attached picture: '))
  expect(prompt).not.toContain(join(dir, 'project'))
})

test('AP-6: however often it is tried again, there is one note and one path', async () => {
  await roomIn('project')
  const [a, b] = [picture('a'), picture('b')]
  lose(b.mediaId)
  await send('Look', [
    { mediaId: a.mediaId, name: 'a.png' },
    { mediaId: b.mediaId, name: 'b.png' },
  ])
  await finished()
  const again = async (count: number) => {
    expect((await retryLast({ another: true })).statusCode).toBe(202)
    await finished(count)
  }
  await again(2)
  const other = await worksIn('other')
  await again(3)
  await again(4)
  const { prompt } = calls().at(-1)!
  expect(told()).toHaveLength(1)
  expect(told()[0]!.startsWith(`${other}/attachments/`)).toBe(true)
  for (const once of ['could not be saved to your workspace): b.png', NOTE, 'Don’t guess what a'])
    expect(prompt.split(once), once).toHaveLength(2)
  expect(prompt).not.toContain(join(dir, 'project', 'attachments'))
})

test('AP-7: a refused retry writes nothing', async () => {
  await roomIn('project')
  await send('Look', [{ mediaId: picture('a').mediaId }])
  await finished()
  const other = await worksIn('other')
  await pause()
  expect((await retryLast({})).statusCode).toBe(409)
  expect(existsSync(join(other, 'attachments'))).toBe(false)
  expect(launches).toBe(1)
})

test('AP-i1, AP-i3: whatever happens while messages wait, each picture is given where the turn works or named, unseen by Git', async () => {
  const folders = ['one', 'two'].map((name) => join(dir, name))
  await roomIn(null, { runtime: 'codex' })
  for (const folder of folders) {
    mkdirSync(folder)
    gitIn(folder, ['init', '-q', '-b', 'main'])
    await worksIn(basename(folder))
  }
  const listed = (await request('GET', '/api/workspaces')).json() as { workspaces: { id: string; path: string }[] } // prettier-ignore
  const move = (to: number) => {
    const at = listed.workspaces.find(({ path }) => path === folders[to])
    return request('PUT', `/api/rooms/${roomId}/workspace`, { workspaceId: at?.id ?? null })
  }
  let count = 0
  const met = { given: 0, named: 0, moved: 0, together: 0, nothing: 0 }
  const lost = fc.constantFrom('no', 'no', 'file', 'copy', 'both')
  const message = fc.record({
    folder: fc.nat(2),
    text: fc.boolean(),
    pictures: fc.array(lost, { minLength: 1, maxLength: 3 }),
  })
  await fc.assert(
    fc.asyncProperty(
      fc.array(message, { minLength: 1, maxLength: 3 }),
      fc.nat(2),
      async (messages, last) => {
        await pause()
        const all: { name: string; bytes: Buffer; lost: string }[] = []
        for (const { folder, text, pictures } of messages) {
          await move(folder)
          const made = pictures.map((lost) => {
            const name = `p${++count}.png`
            return { ...picture(name), name, lost }
          })
          all.push(...made)
          const sent = await send(text ? 'Look' : '', made.map(({ mediaId, name }) => ({ mediaId, name }))) // prettier-ignore
          const parts = sent.message.parts.filter((part) => part.kind === 'image')
          for (const [n, one] of made.entries()) {
            if (one.lost === 'file' || one.lost === 'both')
              rmSync(join(folders[folder] ?? workspace, parts[n]!.saved!.at(-1)!.path))
            if (one.lost === 'copy' || one.lost === 'both') lose(one.mediaId)
          }
        }
        await move(last)
        const before = existsSync(log) ? calls().length : 0
        const known = new Set(replies().map(({ id }) => id))
        await resume()
        const open = db.sqlite.prepare("SELECT count(*) AS n FROM message_runs WHERE state IN ('pending', 'active')") // prettier-ignore
        await vi.waitFor(() => expect(open.get()).toEqual({ n: 0 }), { timeout: 30_000, interval: 20 }) // prettier-ignore
        const place = folders[last] ?? workspace
        const ran = existsSync(log) ? calls().slice(before) : []
        const said = replies().filter(({ id }) => !known.has(id)).map(textOf).join(' ') // prettier-ignore
        const given: string[] = []
        for (const { cwd, prompt, args } of ran) {
          expect(cwd).toBe(place)
          const files = toldIn(prompt)
          for (const path of files) expect(path.startsWith(`${place}/attachments/`)).toBe(true)
          given.push(...files.map((path) => readFileSync(path).toString('latin1')))
          expect(args.filter((arg) => arg.startsWith('--image'))).toEqual(files.map((path) => `--image=${path}`)) // prettier-ignore
          expect(prompt.includes(NOTE)).toBe(files.length > 0)
        }
        for (const { name, bytes, lost } of all) {
          const isGiven = given.filter((one) => one === bytes.toString('latin1')).length
          const isNamed = said.split(`didn’t get the picture “${name}”`).length - 1
          expect([isGiven, isNamed]).toEqual(isGiven ? [1, 0] : [0, 1])
          if (lost === 'no' || lost === 'file') expect(isGiven).toBe(1)
          met[isGiven ? 'given' : 'named']++
        }
        if (ran.length === 0) met.nothing++
        if (messages.some(({ folder }) => folder !== last)) met.moved++
        if (messages.length > 1) met.together++
        for (const folder of folders)
          expect(gitIn(folder, ['status', '--porcelain', '--untracked-files=all'])).toBe('')
      },
    ),
    { numRuns: 25 },
  )
  for (const [what, times] of Object.entries(met)) expect(times, what).toBeGreaterThan(0)
}, 180_000)
