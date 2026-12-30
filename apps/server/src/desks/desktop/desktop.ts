import { z } from 'zod'
import type { DriverTool } from '../box/switches.ts'
import { plainWords, type DriverLine } from './driver-line.ts'
import { pictureOf } from './picture.ts'
import {
  DESKTOP_LIMITS,
  DesktopError,
  SCREEN,
  type Desktop,
  type DesktopStep,
  type DesktopWindow,
  type Point,
} from './types.ts'
import { typeable, typingParts } from './typing.ts'

// What Score does on a Linux desktop, each as one tool of the driver. Everything goes to the point on the screen that the last picture
// showed, never to a window in the background, which the driver can't do here (linux-desktop trial, 2026-12-30).

/** The whole screen as the place of an action. */
const ON_SCREEN = { target: { kind: 'desktop', display_id: 'primary' } }
/** The name beside the driver's pointer, which the person sees in the viewer. */
const SESSION = { session: 'agent' }
const SCROLL_MOST = 50

const Windows = z.object({ windows: z.array(z.unknown()) })
const Whole = z.number().int()
const Window = z.object({
  window_id: Whole,
  pid: Whole,
  title: z.string(),
  bounds: z.object({ x: Whole, y: Whole, width: Whole.positive(), height: Whole.positive() }),
})

const wrong = (message: string) => new DesktopError('wrong', message)
function onScreen({ x, y }: Point): Point {
  const inside = (value: number, size: number) =>
    Number.isInteger(value) && value >= 0 && value < size
  if (!inside(x, SCREEN.width) || !inside(y, SCREEN.height))
    throw wrong(
      `The point must be on the screen: x from 0 to ${SCREEN.width - 1}, y from 0 to ${SCREEN.height - 1}, in whole numbers.`,
    )
  return { x, y }
}

function windowOf(found: unknown): DesktopWindow[] {
  const known = Window.safeParse(found)
  if (!known.success) return []
  const { window_id: id, pid, title, bounds } = known.data
  const { x, y, width, height } = bounds
  if (x >= SCREEN.width || y >= SCREEN.height || x + width <= 0 || y + height <= 0) return []
  return [{ id, pid, title: plainWords(title, DESKTOP_LIMITS.titleLetters), x, y, width, height }]
}

export function createDesktop(line: DriverLine): Desktop {
  const mayGoOn = ({ signal, personWaits }: DesktopStep) => !signal.aborted && !personWaits()
  const ask = (tool: DriverTool, args: object, step: DesktopStep) => {
    if (!mayGoOn(step)) throw new DesktopError('stopped', 'This was stopped before it began.')
    return line.call(tool, { ...args, ...SESSION }, step.signal)
  }
  const act = async (tool: DriverTool, args: object, step: DesktopStep): Promise<void> => {
    await ask(tool, { ...ON_SCREEN, ...args }, step)
  }

  return {
    async look(step) {
      const { png } = await ask('get_desktop_state', {}, step)
      if (png === null)
        throw new DesktopError('unreadable', 'The desktop gave no picture. Look again.')
      return pictureOf(png)
    },
    async windows(step) {
      const { data } = await ask('list_windows', {}, step)
      const known = Windows.safeParse(data)
      if (!known.success)
        throw new DesktopError('unreadable', 'The desktop gave no list of its windows.')
      return known.data.windows.flatMap(windowOf).slice(0, DESKTOP_LIMITS.windows)
    },
    async open(program, args, step) {
      // The driver cuts this at each space, so a name with one would start something else.
      if (!/^[\w./+-]{1,200}$/.test(program))
        throw wrong('Name one program, or its full path, without spaces. Its arguments go apart.')
      if (args.length > 50 || args.some((one) => one.length > 4000 || one.includes('\0')))
        throw wrong('These arguments can’t be given to a program.')
      await ask('launch_app', { name: program, additional_arguments: args }, step)
    },
    async front({ id, pid }, step) {
      await ask('bring_to_front', { pid, window_id: id }, step)
    },
    click: async (at, { button = 'left', double = false }, step) =>
      act('click', { ...onScreen(at), button, ...(double ? { count: 2 } : {}) }, step),
    async type(text, step) {
      const plain = typeable(text)
      const all = [...plain].length
      let typed = 0
      for (const part of typingParts(plain)) {
        if (!mayGoOn(step))
          throw new DesktopError(
            'stopped',
            `The typing was stopped: ${typed} of ${all} characters were typed. Look before you go on.`,
          )
        await act('type_text', { text: part }, step)
        typed += [...part].length
      }
    },
    async key(key, modifiers, step) {
      if (!/^(\w{1,20}|[!-~])$/.test(key))
        throw wrong('Name one key, such as “return”, “tab” or “a”.')
      await act('press_key', { key, modifiers }, step)
    },
    async scroll(at, direction, amount, step) {
      if (!Number.isInteger(amount) || amount < 1 || amount > SCROLL_MOST)
        throw wrong(`Scroll by 1 to ${SCROLL_MOST} steps.`)
      await act('scroll', { ...onScreen(at), direction, amount }, step)
    },
    async drag(from, to, step) {
      const [start, end] = [onScreen(from), onScreen(to)]
      await act('drag', { from_x: start.x, from_y: start.y, to_x: end.x, to_y: end.y }, step)
    },
    settled: () => line.settled(),
    close: () => line.close(),
  }
}
