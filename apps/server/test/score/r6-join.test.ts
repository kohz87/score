import { expect, test, vi } from 'vitest'
import { SHARED_OFF } from '../../src/desks/desks.ts'
import { rows } from './engine-helpers.ts'
import { MODEL, PASSWORD, settled, start, stop, until } from './join-helpers.ts'
import {
  browse,
  clickAt,
  FORM,
  handBack,
  input,
  placeOf,
  screened,
  SHOP,
  take,
  through,
  typed,
  withPassword,
} from './r6-helpers.ts'
import { cards, said, status } from './tools-join-helpers.ts'

// RT.R6-8: whole turns with a screen on a whole server in fake mode, while no process may be started. No test can reach the
// network or look a name up (`helpers/no-network.ts`).

const started = vi.hoisted(() => ({ list: [] as string[] }))
vi.mock('node:child_process', async (original) => {
  const real = await original<Record<string, unknown>>()
  // Git is for the notes' folder and python for the check of the coding programs' starter.
  const known = /^(?:git|(?:.*\/)?python3)$/
  const names = ['spawn', 'spawnSync', 'execFile', 'execFileSync', 'fork', 'exec', 'execSync']
  const guarded = (name: string) => {
    const work = real[name] as (...args: unknown[]) => unknown
    const guard = (...args: unknown[]) => {
      started.list.push(String(args[0]))
      if (!known.test(String(args[0]))) throw new Error(`Fake mode started ${String(args[0])}`)
      return work(...args)
    }
    return Object.assign(guard, work)
  }
  return { ...real, ...Object.fromEntries(names.map((name) => [name, guarded(name)])) }
})

const OWN = '/api/agents/writer/bot-screen'
const SHARED = '/api/shared-browser'

test('a whole story on the agent’s own screen: cards, a form, a way out, a picture, a take-over', async () => {
  const joined = await start()
  await withPassword(joined)
  const chat = await screened(joined)
  const go = async (steps: string) => {
    const run = await browse(joined, chat, steps)
    const asked = await through(joined, run)
    return { asked, said: said(joined, run).replaceAll('I use a tool for that.', '').trim(), run }
  }

  // Each site is asked about once to be opened and once to be used.
  const form = await go(`open ${FORM}; read; type Message=Hello; click Send`)
  expect(form.asked).toHaveLength(2)
  for (const card of form.asked) expect(placeOf(card)).toMatchObject({ kind: 'desk' })
  expect(form.said).toMatch(/^Done: /)
  expect(form.said).toContain('form.example/sent')
  expect((await go('read; click Write another')).asked).toEqual([])

  // A link to a site nobody allowed is stopped, and the agent is told where it leads.
  const away = await go('open https://away.example/; read; click Another site')
  expect(away.asked).toHaveLength(2)
  expect(away.said).toContain('This leads to https://shop.example')
  expect((await go('read')).said).toContain('away.example')
  expect((await go(`open ${SHOP}`)).asked).toHaveLength(1)

  // Pictures only for a model that takes them.
  expect((await go('look')).said).toBe('I have no tool browser_look here.')
  const price = { model: MODEL, inputUsd: 1, outputUsd: 10, cacheReadUsd: null, cacheWriteUsd: null } // prettier-ignore
  await joined.api('PUT', '/api/model-providers/writer-models/prices', {
    ...price,
    pictures: true,
  })
  const pictures = () => rows(joined.server.db, 'SELECT * FROM media').length
  const before = pictures()
  expect((await go('look')).said).toMatch(/^Done: /)
  expect(pictures()).toBe(before + 1)

  // A person takes over. Only they see it, only a paired browser may look at all, and the agent waits.
  await go(`open ${FORM}; read`)
  const frame = await joined.request('GET', `${OWN}/frame`)
  expect([frame.statusCode, frame.headers['content-type']]).toEqual([200, 'image/png'])
  const taken = await take(joined, OWN)
  expect(await joined.api('GET', OWN)).toMatchObject({ state: 'running', control: {} })
  for (const path of ['', '/frame']) {
    const stranger = await joined.server.app.inject({ method: 'GET', url: OWN + path })
    expect(stranger.statusCode, path).toBe(401)
  }
  const waits = await browse(joined, chat, 'read')
  await input(joined, OWN, taken, [...clickAt(60, 105), ...typed('From me')])
  expect(status(joined, waits)).toBe('running')
  await handBack(joined, OWN, taken)
  await settled(joined, waits)
  expect(said(joined, waits)).toContain('A person used this screen in between.')
  // The page is as the person left it, and what is typed there now still goes through the same permission.
  const after = await go('read; type To=A; click Send')
  expect(after.asked).toEqual([])
  expect(after.said).toContain('form.example/sent')
  expect(rows(joined.server.db, "SELECT 1 FROM score_tool_runs WHERE state = 'started'")).toEqual(
    [],
  )

  // Turned off: its screen is gone, and so is what it was allowed.
  await joined.api('PATCH', '/api/agents/writer/profile', { screen: false })
  expect(await joined.api('GET', OWN)).toMatchObject({ state: 'unavailable' })
  expect((await go(`open ${FORM}`)).said).toBe('I have no tool browser_open here.')
  await joined.api('PATCH', '/api/agents/writer/profile', { screen: true })
  await until(() => rows(joined.server.db, 'SELECT 1 FROM score_grants WHERE ended_at IS NULL').length === 0) // prettier-ignore
  expect((await go(`open ${FORM}`)).asked).toHaveLength(1)

  // Removed: nobody can look at it any more.
  expect((await joined.request('DELETE', '/api/score-agents/writer')).statusCode).toBe(204)
  expect((await joined.request('GET', OWN)).statusCode).toBe(404)
  await stop(joined)
  expect(started.list.filter((name) => /docker|bwrap|systemd|Xvnc|chrome/.test(name))).toEqual([])
  expect(joined.log.join('\n')).not.toMatch(/Fake mode started|outside this machine|global fetch/)
}, 120_000)

test('the shared browser: off until the password turns it on, its own cards, one agent at a time, forgotten', async () => {
  const joined = await start()
  await withPassword(joined)
  const chat = await screened(joined)
  const settings = '/api/settings/shared-browser'
  const off = await joined.api<{ on: boolean; note: string; readers: unknown[] }>('GET', settings)
  expect(off.on).toBe(false)
  expect(off.note).toMatch(/without its own inner sandbox.*Sign in only to accounts/s)

  const refused = await browse(joined, chat, `shared ${FORM}`)
  await settled(joined, refused)
  expect(cards(joined, refused)).toEqual([])
  expect(said(joined, refused)).toContain(SHARED_OFF)
  // Nor can a person open it by its picture.
  const closed = await joined.request('POST', `${SHARED}/take-over`, { password: PASSWORD })
  expect([closed.statusCode, closed.json()]).toMatchObject([503, { error: { message: SHARED_OFF } }]) // prettier-ignore

  for (const [body, code] of [
    [{ on: true }, 400],
    [{ on: true, password: 'wrong' }, 403],
  ] as const)
    expect((await joined.request('PUT', settings, body)).statusCode).toBe(code)
  expect(await joined.api('PUT', settings, { on: true, password: PASSWORD })).toMatchObject({ on: true }) // prettier-ignore

  // Allowed on its own screen, the site is asked about again here, and the card says where.
  await through(joined, await browse(joined, chat, `open ${FORM}`))
  const shared = await browse(joined, chat, `shared ${FORM}; read`)
  const asked = await through(joined, shared)
  expect(asked.map((card) => placeOf(card).kind)).toEqual(['shared-desk'])
  expect(said(joined, shared)).toContain('Done: ')

  // A card for it waits, and is closed when it is turned off; so is what was allowed there, and only that.
  const waiting = await browse(joined, chat, `shared ${SHOP}`)
  await until(() => cards(joined, waiting).length === 1)
  expect(await joined.api('PUT', settings, { on: false })).toMatchObject({ on: false })
  await settled(joined, waiting)
  expect(cards(joined, waiting)[0]).toMatchObject({ closed_reason: 'settings_changed' })
  const live = rows(
    joined.server.db,
    `SELECT json_extract(a.place, '$.kind') AS kind FROM score_grants g
     JOIN approvals a ON a.id = g.approval_id WHERE g.ended_at IS NULL`,
  )
  expect(live).toEqual([{ kind: 'desk' }])
  expect(await joined.api('GET', SHARED)).toMatchObject({
    state: 'unavailable',
    reason: SHARED_OFF,
  })

  // "Forget this browser", with the password only.
  await joined.api('PUT', settings, { on: true, password: PASSWORD })
  const taken = await take(joined, SHARED)
  expect(taken.takeoverId).toEqual(expect.any(String))
  const forget = `${SHARED}/forget`
  expect((await joined.request('POST', forget, { password: 'wrong' })).statusCode).toBe(403)
  expect((await joined.request('POST', forget, {})).statusCode).toBe(400)
  expect(await joined.api('GET', SHARED)).toMatchObject({ state: 'running' })
  expect((await joined.request('POST', forget, { password: PASSWORD })).statusCode).toBe(204)
  expect(await joined.api('GET', SHARED)).toMatchObject({ state: 'off' })
  await stop(joined)
  expect(joined.log.join('\n')).not.toContain(PASSWORD)
}, 120_000)

test('without pairing nobody reads or changes the settings of the shared browser', async () => {
  const joined = await start()
  const headers = { 'x-score-client': 'web' }
  for (const [method, url, payload] of [
    ['GET', '/api/settings/shared-browser', undefined],
    ['PUT', '/api/settings/shared-browser', { on: false }],
    ['POST', '/api/shared-browser/forget', { password: PASSWORD }],
  ] as const) {
    const answer = await joined.server.app.inject({ method, url, headers, ...(payload ? { payload } : {}) }) // prettier-ignore
    expect(answer.statusCode, url).toBe(401)
  }
})
