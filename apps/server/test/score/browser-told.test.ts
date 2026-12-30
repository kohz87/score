import { expect, test } from 'vitest'
import { browserWorld } from './browser-helpers.ts'
import { engineSuite } from './engine-helpers.ts'
import { openRun, tick } from './gate-helpers.ts'

// What an agent of Score's own hears of a person who had its browser.

engineSuite()

const FORM = 'https://form.example/'

// DT-32: “A person took over…” or “… used this screen in between” was the answer, and the next look said it again.
test('a person who was told of in another answer isn’t told of again, but a second one is', async () => {
  const world = browserWorld()
  world.setMode('off')
  const run = openRun(world.db, 'r1')
  const { text } = await world.call(run, 'browser_open', { url: FORM })
  const { take, handBack } = world.desks
  const during = async () => {
    world.fakeOf('builder').onMessage = (called) => {
      if (called === 'Page.captureScreenshot') take('builder')
    }
    const got = await world.call(run, 'browser_look')
    world.fakeOf('builder').onMessage = () => undefined
    handBack('builder')
    return got
  }
  const waiting = async () => {
    take('builder')
    const read = world.call(run, 'browser_read')
    await tick()
    handBack('builder')
    return read
  }
  /** After the gate and before the tool. */
  const before = async () => {
    const page = await world.call(run, 'browser_read')
    const send = { do: 'click', ref: world.refOf(page.text, 'Send') }
    const between = () => (take('builder'), handBack('builder'))
    return world.call(run, 'browser_act', send, { between })
  }
  const says = async () => (await world.call(run, 'browser_read')).text.startsWith('A person used')
  expect(text).not.toContain('A person')
  for (const told of [during, waiting, before]) {
    expect((await told()).text).toMatch(/^A person (took over|used) this screen/)
    expect(await says()).toBe(false)
    await told()
    take('builder')
    handBack('builder')
    expect([await says(), await says()]).toEqual([true, false])
  }
})
