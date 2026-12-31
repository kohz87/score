import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, test } from 'vitest'
import { toolchains } from '../../src/runtimes/coding/agent-box/plan.ts'
import { person, run, type Person } from './box-helpers.ts'

// AB-18: a project's browser tests run in the box, so nobody is asked about them.

let someone: Person | undefined
afterEach(async () => {
  await someone?.end()
  someone = undefined
})
const BROWSER = '.cache/ms-playwright/chromium-1/chrome-linux64/chrome'

test('a downloaded browser starts in the box, can’t be changed there, and the agent is told of it', async () => {
  someone = person()
  someone.put(`person/${BROWSER}`, '#!/bin/sh\necho a made-up browser\n', 0o755)
  someone.put('person/.cache/other/kept.txt', 'made-up')
  const turn = await someone.begin()
  const inBox = (command: string) => run(turn, command, someone!.project)

  const started = await inBox('"$PLAYWRIGHT_BROWSERS_PATH"/chromium-1/chrome-linux64/chrome')
  expect(started).toMatchObject({ code: 0, out: 'a made-up browser\n' })
  expect((await inBox('echo x > "$PLAYWRIGHT_BROWSERS_PATH"/new')).code).not.toBe(0)
  expect(existsSync(someone.at('person/.cache/ms-playwright/new'))).toBe(false)
  // Only the browsers: nothing that lies beside them.
  expect((await inBox('ls "$PLAYWRIGHT_BROWSERS_PATH"/../other')).code).not.toBe(0)
  expect(turn.note).toContain(someone.at('person/.cache/ms-playwright'))
  expect(turn.note).toContain('--no-sandbox')
})

test('without a downloaded browser nothing is said of one', async () => {
  someone = person()
  const turn = await someone.begin()
  expect(turn.note).not.toContain('Playwright')
  expect(await run(turn, 'echo "[$PLAYWRIGHT_BROWSERS_PATH]"', someone.project)).toMatchObject({
    out: '[]\n',
  })
})

test('only a real folder with a browser is shown, so that a link or a project in it can’t shut the box', async () => {
  const none = { chrome: null, downloaded: null }
  const top = realpathSync(mkdtempSync(join(tmpdir(), 'ab-chrome-')))
  const cache = join(top, '.cache', 'ms-playwright')
  const found = (folder = join(top, 'project')) =>
    toolchains(top, process.execPath, folder, join(top, 'chrome'))
  try {
    mkdirSync(join(top, 'chrome'))
    mkdirSync(cache, { recursive: true })
    expect(found().browsers).toEqual(none)
    writeFileSync(join(top, 'chrome', 'google-chrome'), '', { mode: 0o755 })
    mkdirSync(join(cache, 'chromium-1'))
    const all = { chrome: join(top, 'chrome'), downloaded: cache }
    expect(found().browsers).toEqual(all)
    expect(found().programs).toEqual(expect.arrayContaining(Object.values(all)))
    expect(found(join(cache, 'project')).browsers).toEqual({ ...all, downloaded: null })

    rmSync(cache, { recursive: true })
    writeFileSync(cache, '')
    expect(found().browsers.downloaded).toBeNull()
  } finally {
    rmSync(top, { recursive: true, force: true })
  }

  someone = person()
  someone.put('person/chromium-notes.txt', 'made-up')
  mkdirSync(someone.at('person/.cache'))
  symlinkSync(someone.at('person'), someone.at('person/.cache/ms-playwright'))
  const turn = await someone.begin()
  expect(await run(turn, `echo works; ls ${someone.at('person')}`, someone.project)).toMatchObject({
    out: 'works\nproject\n',
  })
})
