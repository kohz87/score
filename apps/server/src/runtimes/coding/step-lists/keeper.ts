import type { DatabaseSync } from 'node:sqlite'
import { beforeOf, saveList } from '../../../domain/work-status/lists.ts'
import { StepList } from '../../../domain/work-status/step-list.ts'
import type { DomainEventDraft } from '../../../hub/ingest.ts'
import type { LineParser, StepsAs } from '../types.ts'
import { StepRecords } from './records.ts'

const SAVE_EVERY_MS = 2_000

export interface KeeperDeps {
  read<T>(fn: (sqlite: DatabaseSync) => T): T
  submit(apply: (sqlite: DatabaseSync, now: string) => DomainEventDraft[]): Promise<unknown>
  onError?: ((error: unknown) => void) | undefined
}

/** Keeps the to-do list of one turn, whichever launch it takes (decision 260). Nothing here can throw: a list is never worth a turn. */
export class StepKeeper {
  /** None: this program tells of no list. */
  private readonly records: StepRecords | undefined
  private list: StepList | undefined
  private timer: NodeJS.Timeout | undefined
  private savedAt = -Infinity

  constructor(
    as: StepsAs | undefined,
    private readonly runId: string,
    private readonly deps: KeeperDeps,
  ) {
    const list = () => (this.list ??= new StepList(deps.read((sqlite) => beforeOf(sqlite, runId))))
    this.records = as && new StepRecords(as, list)
  }

  read(line: string): void {
    this.safely(() => {
      if (!this.records?.read(line, new Date().toISOString())) return
      const left = this.savedAt + SAVE_EVERY_MS - performance.now()
      if (left <= 0) this.save()
      else this.timer ??= setTimeout(() => this.save(), left)
    })
  }

  /** What is new is written before the turn ends. Any number of times. */
  end(): void {
    if (this.timer) this.save()
  }

  private save(): void {
    clearTimeout(this.timer)
    this.timer = undefined
    this.savedAt = performance.now()
    const value = this.list?.value()
    if (!value) return
    void (async () =>
      this.deps.submit((sqlite, now) => saveList(sqlite, this.runId, value, now)))().catch(
      (error: unknown) => this.tell(error),
    )
  }

  private safely(act: () => void): void {
    try {
      act()
    } catch (error) {
      // A line that is no JSON is counted by the parser.
      if (!(error instanceof SyntaxError)) this.tell(error)
    }
  }
  private tell(error: unknown): void {
    try {
      this.deps.onError?.(error)
    } catch {
      // Nobody is left to tell.
    }
  }
}

/** The parser as a launch gets it: each line also goes to the keeper, after the parser has taken from it what it needs. */
export function listened<P extends LineParser>(parser: P, keeper: Pick<StepKeeper, 'read'>): P {
  const parse = parser.parse.bind(parser)
  parser.parse = (line) => {
    const events = parse(line)
    keeper.read(line)
    return events
  }
  return parser
}
