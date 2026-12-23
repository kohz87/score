import { closeSync, existsSync, openSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Pairs one browser with the shared server before the first spec (RT.U1-30): only a paired browser gets live events, so
 * every page of the `chromium` project starts with this session. `pair()` (pair.ts) finds the same session and uses it.
 * A spec about an unpaired browser starts without it: `test.use({ storageState: { cookies: [], origins: [] } })`.
 */
export default async function globalSetup(): Promise<void> {
  const home = process.env.SCORE_E2E_HOME!
  const session = join(home, 'paired-session.json')
  const state = join(home, 'paired-state.json')
  const origin = `http://127.0.0.1:${process.env.SCORE_WEB_PORT ?? '5173'}`
  if (!existsSync(session)) {
    const log = join(home, 'dev.log')
    let token: string | undefined
    for (const end = Date.now() + 30_000; !token && Date.now() < end;) {
      token = existsSync(log) ? /\/pair#([\w-]+)/.exec(readFileSync(log, 'utf8'))?.[1] : undefined
      if (!token) await new Promise((resolve) => setTimeout(resolve, 200))
    }
    const answer = await fetch(`${origin}/api/session/pair`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-score-client': 'web', origin },
      body: JSON.stringify({ token }),
    })
    const [name, value] = (answer.headers.get('set-cookie') ?? '').split(';')[0]!.split('=')
    if (!answer.ok || !name || !value)
      throw new Error(`Couldn’t pair with the e2e server: ${answer.status} ${await answer.text()}`)
    const cookie = { name, value, domain: '127.0.0.1', path: '/', expires: -1 }
    writeFileSync(
      session,
      JSON.stringify([{ ...cookie, httpOnly: true, secure: false, sameSite: 'Strict' }]),
    )
    closeSync(openSync(join(home, 'paired.lock'), 'w'))
  }
  writeFileSync(state, `{"cookies":${readFileSync(session, 'utf8')},"origins":[]}`)
}
