import { duplexPair, type Duplex } from 'node:stream'
import type { FakeBrowser } from '../browser/fake-browser.ts'
import { drawPage } from '../browser/fake-picture.ts'
import type { DriverTool } from '../box/switches.ts'
import { encodePng } from '../view/png.ts'

// The Linux desktop of fake mode: the made-up browser fills its screen, and this answers as the program that operates a real one.
// Nothing is started, and nothing of it leaves this process.

const KEYS: Record<string, string> = {
  ...{ return: 'Enter', enter: 'Enter', tab: 'Tab', escape: 'Escape', backspace: 'Backspace' },
}

interface Asked {
  id: number
  params: { name: DriverTool; arguments: Record<string, unknown> }
}

/** Score's end of the line. `programs`: what was opened there, for as long as the desk is on. */
export function connectFakeDesktop(browser: FakeBrowser, programs: string[]): Duplex {
  const [score, driver] = duplexPair()
  const windows = () =>
    [...programs, ...(browser.url === 'about:blank' ? [] : [browser.page.title])].map(
      (title, n) => ({
        ...{ window_id: n + 1, pid: n + 1, title },
        bounds: { x: 0, y: 0, width: browser.drawn().size[0], height: browser.drawn().size[1] },
      }),
    )
  function act(tool: DriverTool, args: Record<string, unknown>): void {
    if (tool === 'click') browser.person({ click: [Number(args['x']), Number(args['y'])] })
    if (tool === 'type_text') browser.person({ type: String(args['text']) })
    if (tool === 'press_key') {
      const key = String(args['key'])
      browser.person({ key: KEYS[key.toLowerCase()] ?? key })
    }
    if (tool === 'launch_app') {
      const page = (args['additional_arguments'] as string[]).find((one) => URL.canParse(one))
      if (page !== undefined) browser.do({ go: page })
      else programs.push(String(args['name']))
    }
  }
  function answer({ id, params: { name, arguments: args } }: Asked): void {
    act(name, args)
    const content: object[] = [{ type: 'text', text: 'Made up.' }]
    if (name === 'get_desktop_state') {
      const drawn = browser.drawn()
      const png = encodePng(...drawn.size, drawPage(drawn))
      content.push({ type: 'image', data: png.toString('base64'), mimeType: 'image/png' })
    }
    const result = { content, structuredContent: { windows: windows() } }
    driver.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\n')
  }
  let text = ''
  driver.setEncoding('utf8')
  driver.on('error', () => undefined)
  driver.on('end', () => driver.destroy())
  driver.on('data', (piece: string) => {
    const lines = (text + piece).split('\n')
    text = lines.pop()!
    for (const line of lines) answer(JSON.parse(line) as Asked)
  })
  return score
}
