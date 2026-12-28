import type { LongWork } from '@score/contract'
import { redact } from '../../../redact.ts'
import type { OpenQuestion } from './person-questions.ts'
import { isBeside } from './work-store.ts'

/** So long nothing happened but that something ran in the background. A long check says nothing for a while either. */
export const FORGOTTEN_MS = 3_600_000
const SHOWN = 5
const NAME_MAX = 120

export const STOP_IT = 'Stop what runs in the background'
const LET_IT = 'Let it run'

const nameOf = (text: string) => {
  const line = redact(text)
  return `- ${line.length > NAME_MAX ? `${line.slice(0, NAME_MAX)} …` : line || 'a command'}`
}

/**
 * A server that was forgotten keeps a long turn open for ever, as it goes on for as long as something runs (LW-2). After an hour
 * without news the person is asked about them, until they have answered once; nothing is stopped without them.
 */
export class Forgotten {
  private timer: NodeJS.Timeout | undefined
  private open: OpenQuestion | null = null
  /** What runs now, and what the person was asked about. */
  private now = ''
  private readonly asked = new Set<string>()

  constructor(
    private readonly deps: {
      work: () => LongWork
      ask: (question: string, options: readonly string[]) => OpenQuestion
      stop: (tasks: readonly string[]) => void
      afterMs?: number | undefined
    },
  ) {}

  /** Something happened. */
  look(): void {
    const running = this.running()
    const now = running.map(({ id }) => id).join('\n')
    if (now !== this.now) {
      this.open?.withdraw()
      this.open = null
    }
    this.now = now
    clearTimeout(this.timer)
    if (now === '' || this.asked.has(now)) return
    this.timer = setTimeout(() => this.ask(), this.deps.afterMs ?? FORGOTTEN_MS)
  }

  end(): void {
    clearTimeout(this.timer)
    this.open?.withdraw()
  }

  private running(): { id: string; name: string }[] {
    const work = this.deps.work()
    if (!isBeside(work)) return []
    return [
      ...work.commands.map(({ id, text, state }) => ({ id, name: text, state })),
      ...work.agents.map(({ id, name, state }) => ({ id, name, state })),
    ].filter((one) => one.state === 'running')
  }

  private ask(): void {
    const running = this.running()
    if (running.length === 0) return
    const about = this.now
    this.asked.add(about)
    const more = running.length > SHOWN ? [`- and ${running.length - SHOWN} more`] : []
    const question = [
      'Nothing has happened here for a while. The work goes on for as long as this runs in the background:',
      ...running.slice(0, SHOWN).map(({ name }) => nameOf(name)),
      ...more,
      'Is it still needed?',
    ].join('\n')
    const open = this.deps.ask(question, [STOP_IT, LET_IT])
    this.open = open
    void open.answer.then((answer) => {
      if (this.open === open) this.open = null
      // Taken back, so nobody said anything: the same is asked again when it still runs an hour later.
      if (answer === null) this.asked.delete(about)
      if (answer === STOP_IT) this.deps.stop(running.map(({ id }) => id))
    })
  }
}
