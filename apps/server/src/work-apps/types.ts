import { AppError } from '../runtimes/coding/screen/held-screen.ts'
import type { AppWay } from '../desks/app-ways.ts'

// The app that agents work on in a goal (decision 250): Score starts it from the goal's own copy, in a box without a network.

export { AppError }

/** How a project's app is started: only a person says it, with the password. */
export interface AppSetting {
  /** The real folder of the project. */
  folder: string
  /** One line, run without a shell. */
  command: string
  /** `http://localhost:3000`: where the app believes to be. Nobody but the agent's browser reaches it there. */
  address: string
  /** Made-up or test values that the person typed for it. The app has them, so the agents that write it can read them. */
  values: { name: string; sealed: string }[]
  /** The variable that gets the address of a PostgreSQL beside it (decision 252); null: it has none. */
  database: string | null
}
/** From the project's list (decision 253): run one after the other before each start; `onlyNew`: only while the database is new. */
export interface AppCommand {
  command: string
  onlyNew: boolean
}

export interface RunningApp {
  way: AppWay
  /** Why it doesn't run any more, or null. */
  gone(): string | null
  /** Nothing of it is left afterwards, or its row stays and Score goes on trying. */
  end(): Promise<void>
}

export interface AppStart {
  setting: AppSetting & { prepare: AppCommand[] }
  /** The goal's copy: its code, and the one folder besides its own where it can write. */
  copy: string
  /** Whose database it is. */
  goalId: string
  /** With a new, empty database. */
  newData?: boolean
}

export interface WorkApps {
  /** Why no app can run here, or null. */
  unready(): string | null
  /** Whether enough memory is free for one more, and enough of the disk where this copy is. */
  hasRoom(copy: string | null): Promise<boolean>
  /** Resolves when it answers. Throws `AppError`; then nothing of it runs. */
  start(asked: AppStart, signal: AbortSignal): Promise<RunningApp>
  /** What a person has to run before an app can have a database, or null. */
  needsPostgres(): string | null
  /** Deletes the databases of the goals that aren't kept. */
  tidy(keeps: (goalId: string) => boolean): Promise<void>
  /** Ends what an earlier server left. */
  cleanUp(): Promise<void>
  close(): Promise<void>
}
/** It was started and didn't come up: twice in a row, and the goal waits for a person. */
export class AppFailed extends AppError {}
/** The computer has too little memory or disk space for it now, which is no fault of the app: the goal waits, and nothing is counted. */
export class AppWaits extends AppError {
  /** For the person, in one line. */
  readonly note: string
  constructor(why: string, note: string) {
    super(
      `${why} It isn’t the app’s fault and doesn’t count as one. Do what you can without the app, then end your turn: the goal waits until there is enough, and then you get your part again.`,
    )
    this.note = note
  }
}
