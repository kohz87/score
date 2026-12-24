import { expect, test, type Page } from '@playwright/test'
import { closeSync, existsSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

type Server = 'dev' | 'attempts' | 'score-agent' | 'samples'
/** The specs of the `old-hermes` projects run on the server that still has an agent of the made-up Hermes, `keeper` (RT.R7-8). */
const mainServer = (): Server =>
  test.info().project.name.startsWith('old-hermes') ? 'attempts' : 'dev'

// The dev server prints one single-use pairing link, but specs run in parallel workers. The first
// caller pairs and saves the session cookie; the others wait for it and reuse it. `score-agent` is the server of Score's
// own agents (playwright.config.ts), with a link and a session of its own; `samples` is the one of the README's pictures that
// has the samples of fake mode.
export async function pair(page: Page, server: Server = mainServer()) {
  const home = process.env.SCORE_E2E_HOME!
  const paired = join(home, server === 'dev' ? 'paired' : `${server}-paired`)
  const [state, lock, output] = [
    `${paired}-session.json`,
    `${paired}.lock`,
    join(home, `${server}.log`),
  ]
  let owner = false
  try {
    closeSync(openSync(lock, 'wx'))
    owner = true
  } catch {
    // Another worker is pairing.
  }
  if (owner) {
    try {
      // Under load the server can be listening before its pairing line reaches dev.log: wait for it.
      let token: string | undefined
      await expect
        .poll(
          () => {
            const log = existsSync(output) ? readFileSync(output, 'utf8') : ''
            token = /\/pair#([\w-]+)/.exec(log)?.[1]
            return token
          },
          { timeout: 30_000 },
        )
        .toBeTruthy()
      await page.goto(`/pair#${token}`)
      await expect(page.getByText('This browser is paired')).toBeVisible({ timeout: 15_000 })
      writeFileSync(state, JSON.stringify(await page.context().cookies()))
    } catch (error) {
      // Let another worker try instead of leaving every spec waiting on a session that never comes.
      rmSync(lock, { force: true })
      throw error
    }
    return
  }
  await expect.poll(() => existsSync(state), { timeout: 30_000 }).toBe(true)
  await page.context().addCookies(JSON.parse(readFileSync(state, 'utf8')))
  await page.goto('/')
}

/**
 * The one security password every spec sets on the shared fake server: the first spec to run sets it (it can't be
 * changed without the current one), so specs with different passwords would depend on their order (3.15.0).
 */
export const E2E_SECURITY_PASSWORD = 'e2e share password'
