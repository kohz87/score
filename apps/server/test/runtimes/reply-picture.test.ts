import fc from 'fast-check'
import {
  chmodSync,
  mkdirSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
  readFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import {
  addAgent,
  app,
  db,
  dir,
  finished,
  makeRoom,
  replies,
  request,
  roomId,
  say,
  setupCodingRuntime,
  workspace,
} from './coding-runtime-helpers.ts'
import { gifOf, jpegOf, pngOf, webpOf } from '../workspace/picture-heads.ts'

// Decision 273: a picture that an agent named in its reply. The server alone says what may be shown.

setupCodingRuntime()

const PNG = pngOf(1280, 800)
const JPEG = jpegOf(1280, 800)
const NOT_THERE = 'This picture isn’t there.'
const OUTSIDE = 'This picture isn’t in the folder that the agent worked in.'
const PROTECTED = 'This picture is in a hidden or protected place.'
const NO_PICTURE = 'Score shows only PNG, JPEG, WebP, GIF and SVG pictures and HTML pages here.'

const SVG = '<svg xmlns="http://www.w3.org/2000/svg"><title>Costs</title><script>x()</script></svg>'
const PAGE = '<!doctype html><title>Plan</title><script>document.title = "ran"</script>'

const put = (folder: string, name: string, bytes: Buffer | string = PNG) => {
  mkdirSync(join(folder, name, '..'), { recursive: true })
  writeFileSync(join(folder, name), bytes)
}
const ask = (name: string, folder?: string, agent = 'coder') =>
  request(
    'GET',
    `/api/agents/${agent}/workspace/picture?${new URLSearchParams({ path: name, ...(folder ? { folder } : {}) }).toString()}`,
  )
async function said(name: string, folder?: string): Promise<string> {
  const answer = await ask(name, folder)
  if (answer.statusCode !== 200) return answer.json().error.message as string
  expect(answer.headers['cache-control']).toBe('no-store')
  expect(answer.headers['x-content-type-options']).toBe('nosniff')
  expect(answer.headers['content-security-policy']).toContain('sandbox')
  return String(answer.headers['content-type'])
}
/** A reply that was written in the folder of its room, which isn't the agent's own. */
async function replyIn(): Promise<{ project: string; of: string }> {
  await addAgent()
  await makeRoom()
  const project = join(dir, 'project')
  mkdirSync(project)
  const made = await request('POST', '/api/workspaces', { name: 'Project', path: project })
  await request('PUT', `/api/rooms/${roomId}/workspace`, { workspaceId: made.json().id })
  await say('@coder [fixture:basic] draw it')
  await finished(1)
  return { project: realpathSync(project), of: `of:${replies().at(-1)!.id}` }
}

test('a picture in the folder of the turn is shown in each way of writing its name', async () => {
  const { project, of } = await replyIn()
  put(project, 'out/a.png')
  put(project, 'my shot (1).JPG', JPEG)
  put(workspace, 'own.png')
  for (const name of ['out/a.png', './out/a.png', 'out/../out/a.png', join(project, 'out/a.png')])
    expect(await said(name, of), name).toBe('image/png')
  expect(await said('my shot (1).JPG', of)).toBe('image/jpeg')
  expect((await ask('out/a.png', of)).rawPayload).toEqual(PNG)
  // A file of the agent's own folder is another one, by its name and by its whole path.
  expect(await said('own.png', of)).toBe(NOT_THERE)
  expect(await said(join(workspace, 'own.png'), of)).toBe(OUTSIDE)
  // Without the folder of a turn it is the agent's own.
  expect(await said('own.png')).toBe('image/png')
  expect(await said(join(workspace, 'own.png'))).toBe('image/png')
})

test('nothing outside, hidden, protected or that is no picture', async () => {
  const { project, of } = await replyIn()
  const outside = join(dir, 'elsewhere')
  put(outside, 'x.png')
  put(project, 'out/a.png')
  for (const name of ['.shots/a.png', '.hidden.png', '.git/a.png', '.env.png', 'id_rsa.png'])
    put(project, name)
  put(project, 'half.svg', '<svg xmlns="http://www.w3.org/2000/svg">')
  put(project, 'words.html', Buffer.from([0x3c, 0, 0xff]))
  for (const name of ['.shots/a.svg', '.git/a.html', '.env.svg', 'id_rsa.html'])
    put(project, name, SVG)
  put(outside, 'x.svg', SVG)
  symlinkSync(join(outside, 'x.svg'), join(project, 'away.svg'))
  symlinkSync(join(project, '.shots/a.svg'), join(project, 'inner.svg'))
  put(project, 'notes.txt', 'words')
  put(project, 'words.png', 'words')
  put(project, 'page.png', '<html></html>')
  symlinkSync(join(outside, 'x.png'), join(project, 'away.png'))
  symlinkSync(outside, join(project, 'way'))
  symlinkSync(join(project, '.shots/a.png'), join(project, 'inner.png'))
  symlinkSync(join(project, 'notes.txt'), join(project, 'text.png'))
  symlinkSync(join(project, 'out/a.png'), join(project, 'same.png'))
  mkdirSync(join(project, 'folder.png'))
  const expected: Record<string, string> = {
    [join(outside, 'x.png')]: OUTSIDE,
    '../elsewhere/x.png': OUTSIDE,
    'out/../../elsewhere/x.png': OUTSIDE,
    [`${project}/../elsewhere/x.png`]: OUTSIDE,
    '/tmp/x.png': OUTSIDE,
    '~/x.png': OUTSIDE,
    'away.png': OUTSIDE,
    'way/x.png': OUTSIDE,
    '.shots/a.png': PROTECTED,
    '.hidden.png': PROTECTED,
    '.nothing/a.png': PROTECTED,
    '.git/a.png': PROTECTED,
    '.env.png': PROTECTED,
    'id_rsa.png': PROTECTED,
    'inner.png': PROTECTED,
    'half.svg': 'The file of this picture is broken.',
    'words.html': NO_PICTURE,
    '../elsewhere/x.svg': OUTSIDE,
    'away.svg': OUTSIDE,
    '.shots/a.svg': PROTECTED,
    '.git/a.html': PROTECTED,
    '.env.svg': PROTECTED,
    'id_rsa.html': PROTECTED,
    'inner.svg': PROTECTED,
    'gone.html': NOT_THERE,
    'notes.txt': NO_PICTURE,
    'words.png': NO_PICTURE,
    'page.png': NO_PICTURE,
    'text.png': NO_PICTURE,
    'folder.png': NO_PICTURE,
    'gone.png': NOT_THERE,
    'https://example.com/x.png': NOT_THERE,
    'data:image/png;base64,AA': NOT_THERE,
    [`file://${project}/out/a.png`]: NOT_THERE,
    // A link that stays inside is only another name.
    'same.png': 'image/png',
  }
  const found: Record<string, string> = {}
  for (const name of Object.keys(expected)) found[name] = await said(name, of)
  expect(found).toEqual(expected)
  // Only for a page that is paired.
  const bare = await app.inject({ url: '/api/agents/coder/workspace/picture?path=out/a.png' })
  expect(bare.statusCode).toBe(401)
})

test('whatever way a name goes, only a picture of the folder comes', async () => {
  const { project, of } = await replyIn()
  put(project, 'in/a.png', Buffer.concat([PNG, Buffer.from('mine')]))
  put(project, '.h/a.png')
  put(dir, 'a.png')
  symlinkSync(dir, join(project, 'in/up'))
  symlinkSync(join(project, '.h'), join(project, 'in/h'))
  const part = fc.constantFrom('in', '..', '.', '', '.h', 'up', 'h', 'project', 'a.png')
  const names = fc.tuple(fc.constantFrom('', '/', `${project}/`, `${dir}/`), fc.array(part, { minLength: 1, maxLength: 6 })) // prettier-ignore
  let shown = 0
  await fc.assert(
    fc.asyncProperty(names, async ([from, parts]) => {
      const answer = await ask(`${from}${parts.join('/')}`, of)
      if (answer.statusCode !== 200) return
      shown++
      expect(answer.rawPayload.subarray(-4).toString()).toBe('mine')
    }),
    { numRuns: 300, examples: [[['', ['in', 'a.png']]]] },
  )
  expect(shown).toBeGreaterThan(0)
}, 60_000)

test('a copy that is gone says so; an older reply still shows a picture by its whole path', async () => {
  const { project, of } = await replyIn()
  put(project, 'out/a.png')
  put(workspace, 'own.png')
  // From before Score noted the folder of a run.
  db.sqlite.exec('UPDATE message_runs SET work_copy = NULL')
  expect(await said(join(project, 'out/a.png'), of)).toBe('image/png')
  expect(await said(join(workspace, 'own.png'), of)).toBe('image/png')
  expect(await said('own.png', of)).toContain('can’t find the folder')
  db.sqlite.prepare('UPDATE message_runs SET work_copy = ?').run(project)
  expect(await said('out/a.png', of)).toBe('image/png')
  renameSync(project, `${project}-gone`)
  for (const name of ['out/a.png', join(project, 'out/a.png')])
    expect(await said(name, of)).not.toContain('image/')
  rmSync(`${project}-gone`, { recursive: true })
})

test('NEW RP-4: a small file with more pixels than a page can hold isn’t shown, nor one with a broken head', async () => {
  const { project, of } = await replyIn()
  const large = 'This picture is too large to show here.'
  const heads = { 'a.png': pngOf, 'a.gif': gifOf, 'a.jpg': jpegOf, 'a.webp': webpOf.bind(null, 'VP8X') } // prettier-ignore
  for (const [name, make] of Object.entries(heads)) {
    put(project, name, make(8_000, 5_000))
    expect(await said(name, of), name).toContain('image/')
    put(project, name, make(8_000, 5_001))
    expect(await said(name, of), name).toBe(large)
    put(project, name, make(8_000, 5_000).subarray(0, 14))
    expect(await said(name, of), name).toBe('The file of this picture is broken.')
  }
})

test('NEW RP-5: a link to itself and a file that may not be read are told in words for the person', async () => {
  const { project, of } = await replyIn()
  symlinkSync(join(project, 'round.png'), join(project, 'round.png'))
  put(project, 'closed.png')
  chmodSync(join(project, 'closed.png'), 0)
  for (const name of ['round.png', 'closed.png'])
    expect(await said(name, of), name).toBe('Score can’t read this picture.')
})

test('the message of another agent opens nothing', async () => {
  const { project, of } = await replyIn()
  put(project, 'out/a.png')
  put(workspace, 'out/a.png')
  await addAgent({ id: 'other', name: 'Other' })
  for (const name of ['out/a.png', join(project, 'out/a.png')]) {
    const answer = await ask(name, of, 'other')
    expect([answer.statusCode, answer.json().error.code]).toEqual([409, 'workspace_unavailable'])
  }
})

test('decision 284: a saved drawing comes as a dead picture, and a page only in the walls of every page', async () => {
  const { project, of } = await replyIn()
  put(project, 'chart.svg', SVG)
  put(project, 'page.html', PAGE)
  const drawing = await ask('chart.svg', of)
  expect(drawing.payload).toBe(SVG)
  expect(drawing.headers['content-type']).toBe('image/svg+xml; charset=utf-8')
  // Opened by itself it runs nothing either.
  expect(drawing.headers['content-security-policy']).toBe("default-src 'none'; sandbox")
  // Without the walls only what it is called.
  expect((await ask('page.html', of)).json()).toEqual({
    kind: 'page',
    title: 'Plan',
    needsFiles: false,
  })
  const at = `/api/agents/coder/workspace/picture?${new URLSearchParams({ path: 'page.html', folder: of, view: 'page', scripts: '1' }).toString()}` // prettier-ignore
  const file = `/api/agents/coder/workspace/file?${new URLSearchParams({ path: 'page.html', folder: of, view: 'page', scripts: '1' }).toString()}` // prettier-ignore
  const [page, same] = [await request('GET', at), await request('GET', file)]
  expect(page.payload).toBe(same.payload)
  expect(page.headers['content-security-policy']).toBe(same.headers['content-security-policy'])
  expect(page.headers['content-security-policy']).toContain('sandbox allow-scripts')
  // `view=page` makes no page of a drawing.
  expect((await request('GET', at.replace('page.html', 'chart.svg'))).headers['content-type']).toContain('image/svg') // prettier-ignore
})

test('DR-b: a saved drawing that names itself over and over isn’t shown', async () => {
  const { project, of } = await replyIn()
  const level = (n: number) => `<g id="a${n}">${`<use href="#a${n - 1}"/>`.repeat(10)}</g>`
  const levels = Array.from({ length: 30 }, (_, n) => level(n + 1)).join('')
  put(
    project,
    'bomb.svg',
    `<svg xmlns="http://www.w3.org/2000/svg"><g id="a0"><path/></g>${levels}</svg>`,
  )
  expect(await said('bomb.svg', of)).toBe('This picture is too large to show here.')
  // The same rule as in the chat and on the phone, with the same examples.
  for (const [n, { svg, heavy }] of (
    JSON.parse(
      readFileSync(new URL('../fixtures/phone/heavy-svg.json', import.meta.url), 'utf8'),
    ) as { svg: string; heavy: boolean }[]
  ).entries()) {
    put(project, `shared-${n}.svg`, svg)
    expect((await ask(`shared-${n}.svg`, of)).statusCode, svg.slice(0, 200)).toBe(heavy ? 413 : 200)
  }
})
