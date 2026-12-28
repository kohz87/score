import { existsSync, rmSync, statSync } from 'node:fs'
import { connect, type Socket } from 'node:net'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { answers, listenForApp, type AppLines } from '../../src/work-apps/lines.ts'
import { shortFolder } from '../desks/made-up.ts'

// Score's end of the way to an app in its box (decision 250), on a real socket of a temporary folder.

let folder: string
let lines: AppLines
const made: Socket[] = []
beforeEach(async () => {
  folder = shortFolder()
  lines = await listenForApp(join(folder, 'app.sock'), 60)
})
afterEach(async () => {
  for (const line of made.splice(0)) line.destroy()
  await lines.close()
  rmSync(folder, { recursive: true, force: true })
})
const box = async () => {
  const line = connect(join(folder, 'app.sock'))
  made.push(line)
  line.on('error', () => undefined)
  await new Promise((resolve) => line.once('connect', resolve))
  return line
}
const cut = (line: Socket) => new Promise<void>((resolve) => line.once('close', () => resolve()))

test('a line that waits is handed over once, and one is waited for', async () => {
  expect(statSync(join(folder, 'app.sock')).mode & 0o777).toBe(0o600)
  const first = await box()
  const near = (await lines.take())!
  first.on('data', (bytes) => first.write(`back: ${String(bytes)}`))
  near.write('there')
  near.resume()
  expect(String(await new Promise((resolve) => near.once('data', resolve)))).toBe('back: there')
  const later = lines.take()
  await box()
  expect(await later).not.toBeNull()
  expect(await lines.take()).toBeNull()
})

// LW-s-9: the end of a turn waited until a line had come, or five seconds.
test('who is stopped waits no longer, and the next line is for the next one', async () => {
  await lines.close()
  lines = await listenForApp(join(folder, 'app.sock'), 60_000)
  const over = new AbortController()
  const [stopped, next] = [lines.take(over.signal), lines.take()]
  const asked = answers((signal) => lines.take(signal), 'localhost:3000', over.signal)
  over.abort()
  expect([await stopped, await asked, await lines.take(over.signal)]).toEqual([null, false, null])
  await box()
  expect(await next).not.toBeNull()
})

test('a box that speaks before it was asked loses that line', async () => {
  const line = await box()
  const gone = cut(line)
  line.write('HTTP/1.1 200 OK\r\n\r\nplanted')
  line.resume()
  await gone
  expect(await lines.take()).toBeNull()
})

test('the end cuts all lines and gives nobody one', async () => {
  const [spare, used] = [await box(), await box()]
  const waits = [cut(spare), cut(used)]
  await lines.take()
  spare.resume()
  used.resume()
  await lines.close()
  await Promise.all(waits)
  expect(await lines.take()).toBeNull()
  expect(existsSync(join(folder, 'app.sock'))).toBe(false)
})

test('only an answer of the web counts as one', async () => {
  const ask = async (says: string) => {
    const line = await box()
    line.once('data', () => line.end(says))
    return answers(() => lines.take(), 'localhost:3000', new AbortController().signal)
  }
  expect(await ask('HTTP/1.1 404 Not Found\r\n\r\n')).toBe(true)
  expect(await ask('SSH-2.0-x\r\n')).toBe(false)
  expect(await ask('')).toBe(false)
})
