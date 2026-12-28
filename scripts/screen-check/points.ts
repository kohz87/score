import type { ScreenAnswer } from '../../apps/server/src/runtimes/coding/screen/types.ts'
import { DONE, FILE, OUTSIDE } from './made-up-app.ts'

// What the real browser and the real box have to do for an agent that looks at an app (docs/runbooks/LW-screen-real-check.md). Each point
// says in plain words what was wrong, and never what a page or a program said.

/** An agent's screen on the made-up app, with the real or a made-up browser. */
export interface Stage {
  /** One call of the agent's tools. */
  use(name: string, input?: object): Promise<ScreenAnswer>
  /** How often something outside the app was reached: the page there, or its UDP socket. */
  outside(): number
  /** What the live page shows. */
  change(words: string): void
  /** Whether a file with such a name is anywhere where the browser can write. */
  kept(name: string): Promise<boolean>
  /** Nothing of it runs afterwards. False: something still does, or something went wrong on the way. */
  end(): Promise<boolean>
}
export interface Point {
  id: string
  title: string
  /** Null: it passed. */
  check(stage: Stage): Promise<string | null>
}

/** The first thing that isn't so. */
const first = (...checks: [boolean, string][]): string | null =>
  checks.find(([isSo]) => !isSo)?.[1] ?? null
const REACHED = 'Something outside the app was reached'
const NOT_SEEN = 'The page didn’t come'

/** Opens it and reads it when it has tried everything. */
async function read(stage: Stage, path: string, until = DONE): Promise<string> {
  await stage.use('open', { path })
  await stage.use('wait', { seconds: 20, text: until })
  return (await stage.use('look')).text
}
async function click(stage: Stage, name: string): Promise<string> {
  const { text } = await stage.use('look')
  const ref = new RegExp(`^(e\\d+) [^\\n]*${name}`, 'm').exec(text)?.[1]
  if (ref === undefined) throw new Error('The link isn’t there')
  return (await stage.use('click', { ref })).text
}
/** How wide and high a PNG is. */
const sizeOf = (png?: Buffer) =>
  png && png.length > 24 ? `${png.readUInt32BE(16)} by ${png.readUInt32BE(20)}` : null

export const POINTS: readonly Point[] = [
  {
    id: 'redirects',
    title: 'A redirect inside the app is followed, and one to another site isn’t',
    async check(stage) {
      const inside = await read(stage, '/old')
      await stage.use('open', { path: '/away' })
      const away = await stage.use('look')
      return first(
        [inside.includes('The new place'), 'The one inside the app wasn’t followed'],
        [stage.outside() === 0 && !away.text.includes(OUTSIDE), REACHED],
        [(await read(stage, '/')).includes('Made-up shop'), 'Afterwards the app didn’t open again'],
      )
    },
  },
  {
    id: 'webrtc',
    title: 'A page finds no way out by WebRTC',
    async check(stage) {
      const text = await read(stage, '/calls')
      return first(
        [text.includes('Ways found: '), NOT_SEEN],
        [text.includes('Ways found: 0.'), 'The browser told the page an address'],
        [stage.outside() === 0, REACHED],
      )
    },
  },
  {
    id: 'websocket',
    title: 'A page has a WebSocket to its own app and to no other address',
    async check(stage) {
      const text = await read(stage, '/sockets')
      return first(
        [text.includes(DONE), NOT_SEEN],
        [text.includes('own: heard hello.'), 'The one to its own app didn’t work'],
        [text.includes('other: refused.') && stage.outside() === 0, REACHED],
      )
    },
  },
  {
    id: 'downloads',
    title: 'A download is refused, and the screen goes on',
    async check(stage) {
      await read(stage, '/download')
      await click(stage, 'Get it')
      await stage.use('wait', { seconds: 3 })
      const kept = await stage.kept(FILE)
      const served = await read(stage, '/served')
      return first(
        [served.includes('Files asked for: '), 'Afterwards the app didn’t open again'],
        [!served.includes('Files asked for: 0.'), 'The browser never asked for the file'],
        [!kept, 'The browser kept the file'],
      )
    },
  },
  {
    id: 'width',
    title: 'The page is as wide and high as asked, and the picture too',
    async check(stage) {
      for (const [width, height] of [
        [390, 844],
        [1920, 1080],
      ] as const) {
        await stage.use('open', { path: '/size' })
        await stage.use('size', { width, height })
        await stage.use('wait', { seconds: 5, text: `Inside ${width} by ${height}.` })
        const { text, png } = await stage.use('look', { picture: true })
        const wrong = first(
          [text.includes('Inside '), NOT_SEEN],
          [text.includes(`Inside ${width} by ${height}.`), `The page isn’t ${width} by ${height}`],
          [sizeOf(png) === `${width} by ${height}`, `The picture isn’t ${width} by ${height}`],
        )
        if (wrong !== null) return wrong
      }
      return null
    },
  },
  {
    id: 'live-reload',
    title: 'A page loads again by itself when a file of the app changes',
    async check(stage) {
      stage.change('one')
      const before = await read(stage, '/live', 'Listening.')
      stage.change('two')
      await stage.use('wait', { seconds: 15, text: 'Now: two.' })
      const after = (await stage.use('look')).text
      return first(
        [before.includes('Now: one.') && before.includes('Listening.'), NOT_SEEN],
        [after.includes('Now: two.'), 'It didn’t load again'],
      )
    },
  },
  {
    id: 'other-sites',
    title: 'Pages and links reach no other site, on this computer or on the web',
    async check(stage) {
      const text = await read(stage, '/sites')
      const clicked = await click(stage, 'Leave')
      return first(
        [text.includes(DONE), NOT_SEEN],
        [text.includes('web: refused.') && stage.outside() === 0, REACHED],
        [
          clicked.includes('Only the app itself can be opened here'),
          'The refused link isn’t named',
        ],
      )
    },
  },
]
