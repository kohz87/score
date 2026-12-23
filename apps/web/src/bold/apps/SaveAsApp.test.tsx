import { cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { doing, openApps, refusal, testApp, type Stage } from './apps-test-helpers.tsx'
import { ChatOfFile, type OpenFile } from './save-source.ts'
import { PreviewWords, SaveAsApp } from './SaveAsApp.tsx'

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = vi.fn()
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})
const handed: OpenFile = {
  ...{ id: 'draft:m1:site/timer.html', agentId: 'designer' },
  target: { kind: 'workspace', path: 'site/timer.html' },
}
const FILE = { kind: 'workspace', agentId: 'designer', path: 'site/timer.html' } as const
const SOURCE = { roomId: 'room', messageId: 'm1', file: FILE, etag: 'e1' }
const from = (file: object) => ({ roomId: 'room', title: 'Room', file: file as typeof FILE })
const problems = ['A picture comes from another site.']

const open = (
  file = handed,
  {
    apps = [],
    others = {},
    chat = { roomId: 'room' },
  }: Partial<Pick<Stage, 'apps' | 'others'>> & { chat?: { roomId: string } | null } = {},
) =>
  openApps(apps, {
    ...{ path: '/b/elsewhere' },
    others: { '/api/apps/check': () => ({ name: 'standup timer', problems }), ...others },
    beside: (
      <ChatOfFile value={chat}>
        <SaveAsApp file={file} etag="e1" />
        <PreviewWords file={file} />
      </ChatOfFile>
    ),
  })
const press = (name: string) =>
  doing(() => fireEvent.click(screen.getByRole('button', { name, hidden: true })))
const posts = (stage: Stage) => stage.asked.filter((one) => one.path !== '/api/apps/check')
const nothing = () => screen.queryByRole('button', { name: /Save as/ }) === null

test('a page is saved under the name the person gives it, after what won’t work was said', async () => {
  const made: unknown[] = []
  const stage = await open()
  // The same address reads the list.
  stage.others['/api/apps'] = ({ method, body }) => {
    if (method === 'GET') return { apps: [], scripts: { run: true } }
    made.push(body)
    return Response.json(testApp({ id: 'new', name: 'Our timer' }), { status: 201 })
  }
  expect(screen.getByText(/^Preview\. Saved as an app/)).toBeTruthy()
  await press('Save as app')
  expect(stage.asked).toMatchObject([{ path: '/api/apps/check', body: SOURCE }])
  expect(screen.getByText(problems[0]!)).toBeTruthy()
  const name = screen.getByLabelText<HTMLInputElement>('Name')
  expect(name.value).toBe('standup timer')
  await doing(() => fireEvent.change(name, { target: { value: '  ' } }))
  await press('Save')
  expect(screen.getByText('Give the app a name.')).toBeTruthy()
  expect(made).toEqual([])
  await doing(() => fireEvent.change(name, { target: { value: 'Our timer ' } }))
  await press('Save')
  expect(made).toEqual([{ ...SOURCE, name: 'Our timer' }])
  expect(screen.getByText('“Our timer” is saved as an app.')).toBeTruthy()
  expect(screen.getByText('Open the app').getAttribute('href')).toBe('/b/apps/new')
})

test('refused: why; a lost answer: the same key again, or the app that is there already', async () => {
  const stage = await open()
  let there = false
  stage.others['/api/apps'] = ({ method }) =>
    method === 'GET'
      ? {
          apps: there ? [testApp({ id: 'new', from: from(FILE) })] : [],
          scripts: { run: true },
        }
      : Response.json(testApp({ id: 'new' }), { status: 201 })
  await press('Save as app')
  stage.next.push(refusal(412, 'The page changed after you opened it.'), 'dropped')
  await press('Save')
  expect(screen.getByText('The page changed after you opened it.')).toBeTruthy()
  await press('Save')
  expect(screen.getByText(/^Score didn’t answer/)).toBeTruthy()
  there = true
  stage.next.push('done')
  await press('Save')
  expect(screen.getByText('“standup timer” is saved as an app.')).toBeTruthy()
  const keys = posts(stage).map((one) => one.key)
  expect(keys[0]).not.toBe(keys[1])
  expect(keys[1]).toBe(keys[2])
})

test('a page that has an app becomes its next version; the same page again saves nothing', async () => {
  const mine = testApp({ from: from({ path: FILE.path, kind: FILE.kind, agentId: 'designer' }) })
  const stage = await open(handed, { apps: [mine] })
  let changed = true
  stage.others['/api/apps/timer/versions'] = () => ({ app: { ...mine, version: 3 }, changed })
  await press('Save as new version')
  expect(screen.queryByLabelText('Name')).toBeNull()
  await press('Save')
  expect(posts(stage)).toMatchObject([{ path: '/api/apps/timer/versions', body: SOURCE }])
  expect(screen.getByText('Version 3 of “standup timer” is saved, and runs now.')).toBeTruthy()
  await press('Close')
  changed = false
  await press('Save as new version')
  await press('Save')
  expect(screen.getByText(/^Nothing to save: this is version 3/)).toBeTruthy()
})

test('a page typed into the chat names its block; no other message can be meant', async () => {
  const target = { kind: 'typed', messageId: 'm2', block: 3 } as const
  const stage = await open({ id: 'typed:m2/3', agentId: null, target })
  await press('Save as app')
  const file = { kind: 'typed', messageId: 'm2', block: 3 }
  expect(stage.asked[0]!.body).toEqual({ roomId: 'room', messageId: 'm2', file, etag: null })
})

test('a page that can’t be checked can’t be saved, and says why', async () => {
  await open(handed, { others: { '/api/apps/check': () => refusal(415, 'This page is empty.') } })
  await press('Save as app')
  expect(screen.getByText('This page is empty.')).toBeTruthy()
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Save', hidden: true }).disabled).toBe(true) // prettier-ignore
})

test('nothing is offered outside a chat, or while the server has no apps', async () => {
  await open(handed, { chat: null })
  expect(nothing()).toBe(true)
  cleanup()
  await open(handed, { others: { '/api/apps': () => refusal(404, 'No route.', 'not_found') } })
  expect(nothing()).toBe(true)
  expect(screen.queryByText(/^Preview/)).toBeNull()
})
