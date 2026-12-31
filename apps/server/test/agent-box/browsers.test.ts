import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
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

test('Chrome’s folder is shown where its program is there, and not otherwise', () => {
  const top = realpathSync(mkdtempSync(join(tmpdir(), 'ab-chrome-')))
  try {
    const chrome = join(top, 'chrome')
    mkdirSync(chrome)
    const found = () => toolchains(top, process.execPath, chrome)
    expect(found().programs).not.toContain(chrome)
    expect(found().browsers).toEqual({ chrome: null, downloaded: null })
    writeFileSync(join(chrome, 'google-chrome'), '', { mode: 0o755 })
    expect(found().programs).toContain(chrome)
    expect(found().browsers.chrome).toBe(join(chrome, 'google-chrome'))
  } finally {
    rmSync(top, { recursive: true, force: true })
  }
})
