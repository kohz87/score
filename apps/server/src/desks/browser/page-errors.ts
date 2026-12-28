import { pageLine, plainAddress } from './page-text.ts'
import type { Wire } from './wire.ts'

// What went wrong on the pages of an app that is worked on, for the agent that works on it: errors in its scripts, what it wrote
// to the console as an error or a warning, and requests that failed. These are words of the page, not of Score.

export const ERRORS_KEPT = 50

export class PageErrors {
  /** Each once, with how often it came. */
  private readonly seen = new Map<string, number>()
  private left = 0

  constructor(
    private readonly wire: Wire,
    mine: (session: string | undefined) => boolean,
  ) {
    wire.on('Runtime.exceptionThrown', ({ exceptionDetails: { text, exception } }, on) => {
      if (mine(on)) this.add('Script error', exception?.description ?? text)
    })
    wire.on('Runtime.consoleAPICalled', ({ type, args }, on) => {
      if (!mine(on) || !['error', 'warning', 'assert'].includes(type)) return
      const said = args.slice(0, 20).map(({ value, description }) => {
        if (typeof value === 'string') return value
        return description ?? (value === undefined ? '' : JSON.stringify(value))
      })
      this.add(type === 'warning' ? 'Console warning' : 'Console error', said.join(' '))
    })
    wire.on('Log.entryAdded', ({ entry: { source, level, text, url } }, on) => {
      if (!mine(on) || (level !== 'error' && level !== 'warning')) return
      const at = plainAddress(url)
      this.add(source === 'network' ? 'Request' : 'Browser', at ? `${text} (${at})` : text)
    })
  }

  async begin(session: string): Promise<void> {
    await Promise.all([
      this.wire.send('Runtime.enable', {}, session),
      this.wire.send('Log.enable', {}, session),
    ])
  }

  private add(what: string, words: string): void {
    const line = `${what}: ${pageLine(words) || 'no words'}`
    const times = this.seen.get(line)
    if (times === undefined && this.seen.size >= ERRORS_KEPT) this.left++
    else this.seen.set(line, (times ?? 0) + 1)
  }

  take(): string[] {
    const all = [...this.seen].map(([line, times]) =>
      times > 1 ? `${line} (${times} times)` : line,
    )
    if (this.left > 0) all.push(`${this.left} more aren’t shown.`)
    this.drop()
    return all
  }

  drop(): void {
    this.seen.clear()
    this.left = 0
  }
}
