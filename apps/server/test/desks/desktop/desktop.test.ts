import { randomBytes } from 'node:crypto'
import { expect, test } from 'vitest'
import { DRIVER_TOOLS, SIZE } from '../../../src/desks/box/switches.ts'
import { createDesktop } from '../../../src/desks/desktop/desktop.ts'
import { createDriverLine } from '../../../src/desks/desktop/driver-line.ts'
import { DESKTOP_LIMITS } from '../../../src/desks/desktop/types.ts'
import { encodePng } from '../../../src/desks/view/png.ts'
import { madeUpDriver, plainPng, type Answers } from './made-up-driver.ts'

const step = { signal: new AbortController().signal, personWaits: () => false }
function world(plans: Answers[] = []) {
  const driver = madeUpDriver(plans)
  return { driver, desktop: createDesktop(createDriverLine(driver.socket)) }
}

test('each action is one call of a tool that the box’s policy allows', async () => {
  const { driver, desktop } = world()
  await desktop.open('/usr/bin/xmessage', ['two words'], step)
  await desktop.front({ pid: 7, id: 9 }, step)
  await desktop.click({ x: 0, y: 899 }, { button: 'right' }, step)
  await desktop.click({ x: 1439, y: 0 }, { double: true }, step)
  await desktop.key('a', ['ctrl'], step)
  await desktop.scroll({ x: 5, y: 6 }, 'down', 3, step)
  await desktop.drag({ x: 1, y: 2 }, { x: 3, y: 4 }, step)
  await desktop.type('hello', step)
  expect(driver.asked).toMatchInlineSnapshot(`
    [
      {
        "args": {
          "additional_arguments": [
            "two words",
          ],
          "name": "/usr/bin/xmessage",
          "session": "agent",
        },
        "tool": "launch_app",
      },
      {
        "args": {
          "pid": 7,
          "session": "agent",
          "window_id": 9,
        },
        "tool": "bring_to_front",
      },
      {
        "args": {
          "button": "right",
          "session": "agent",
          "target": {
            "display_id": "primary",
            "kind": "desktop",
          },
          "x": 0,
          "y": 899,
        },
        "tool": "click",
      },
      {
        "args": {
          "button": "left",
          "count": 2,
          "session": "agent",
          "target": {
            "display_id": "primary",
            "kind": "desktop",
          },
          "x": 1439,
          "y": 0,
        },
        "tool": "click",
      },
      {
        "args": {
          "key": "a",
          "modifiers": [
            "ctrl",
          ],
          "session": "agent",
          "target": {
            "display_id": "primary",
            "kind": "desktop",
          },
        },
        "tool": "press_key",
      },
      {
        "args": {
          "amount": 3,
          "direction": "down",
          "session": "agent",
          "target": {
            "display_id": "primary",
            "kind": "desktop",
          },
          "x": 5,
          "y": 6,
        },
        "tool": "scroll",
      },
      {
        "args": {
          "from_x": 1,
          "from_y": 2,
          "session": "agent",
          "target": {
            "display_id": "primary",
            "kind": "desktop",
          },
          "to_x": 3,
          "to_y": 4,
        },
        "tool": "drag",
      },
      {
        "args": {
          "session": "agent",
          "target": {
            "display_id": "primary",
            "kind": "desktop",
          },
          "text": "hello",
        },
        "tool": "type_text",
      },
    ]
  `)
  for (const { tool } of driver.asked) expect(DRIVER_TOOLS).toContain(tool)
  desktop.close()
})

test('what isn’t on the screen, or isn’t a key or a program, is refused before it is asked', async () => {
  const { driver, desktop } = world()
  const at = { x: 1, y: 1 }
  for (const work of [
    () => desktop.click({ x: SIZE.width, y: 0 }, {}, step),
    () => desktop.click({ x: 0, y: -1 }, {}, step),
    () => desktop.click({ x: 0.5, y: 1 }, {}, step),
    () => desktop.drag(at, { x: NaN, y: 1 }, step),
    () => desktop.scroll(at, 'down', 1000, step),
    () => desktop.key('ctrl+a; rm', [], step),
    () => desktop.open('sh -c ls', [], step),
    () => desktop.open('/bin/x', ['a\0'], step),
  ])
    await expect(work()).rejects.toMatchObject({ why: 'wrong' })
  expect(driver.asked).toEqual([])
  desktop.close()
})

test('a picture: small as it is, else as JPEG; and nothing that isn’t a picture of the screen', async () => {
  const { driver, desktop } = world()
  expect(await desktop.look(step)).toEqual({ type: 'image/png', bytes: plainPng, ...SIZE })
  // Of noise, the worst there is.
  driver.state.png = encodePng(SIZE.width, SIZE.height, randomBytes(SIZE.width * SIZE.height * 4))
  expect(driver.state.png.length).toBeGreaterThan(3_000_000)
  const seen = await desktop.look(step)
  expect(seen).toMatchObject({ type: 'image/jpeg', ...SIZE })
  expect(seen.bytes.length).toBeLessThanOrEqual(DESKTOP_LIMITS.pictureBytes)
  for (const png of [
    encodePng(10, 10, new Uint8Array(400)),
    Buffer.from('not a picture'),
    Buffer.concat([plainPng.subarray(0, 40), randomBytes(400_000)]),
  ]) {
    driver.state.png = png
    await expect(desktop.look(step)).rejects.toMatchObject({ why: 'unreadable' })
  }
  desktop.close()
})

test('the windows: only what can be used, their titles as plain short words, and nothing else of the answer', async () => {
  const { driver, desktop } = world()
  const bounds = { x: 5, y: 6, width: 100, height: 50 }
  const good = { window_id: 9, pid: 7, title: 'A\x1b[31m\ntitle', bounds, extra: 'more' }
  driver.state.windows = [
    good,
    { ...good, window_id: 10, title: 'x'.repeat(900) },
    // The window manager's own, which nobody can see.
    { ...good, title: 'Xfwm4', bounds: { x: -1000, y: -1000, width: 5, height: 5 } },
    { ...good, pid: 'seven' },
    'words',
  ]
  const windows = await desktop.windows(step)
  expect(windows[0]).toEqual({ id: 9, pid: 7, title: 'A [31m title', ...bounds })
  expect(windows[1]!.title).toHaveLength(DESKTOP_LIMITS.titleLetters)
  expect(windows).toHaveLength(2)
  driver.state.windows = 'none'
  await expect(desktop.windows(step)).rejects.toMatchObject({ why: 'unreadable' })
  desktop.close()
})

test('the driver’s “no” is passed on in its words, and the end of the line in Score’s', async () => {
  const { desktop } = world(['refuses', 'ends'])
  await expect(desktop.key('return', [], step)).rejects.toMatchObject({
    why: 'refused',
    message: 'The desktop couldn’t do this.',
    said: 'No window has the focus.',
  })
  await expect(desktop.key('return', [], step)).rejects.toMatchObject({ why: 'gone' })
})
