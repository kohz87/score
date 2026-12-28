import { AppError } from '../runtimes/coding/screen/screen-turn.ts'
import type { AppWay } from '../desks/app-ways.ts'

// The app that agents work on in a goal (decision 249): Score starts it from the goal's own copy, in a box without a network.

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
}

export interface RunningApp {
  way: AppWay
  /** Why it doesn't run any more, or null. */
  gone(): string | null
  /** Nothing of it is left afterwards, or its row stays and Score goes on trying. */
  end(): Promise<void>
}

export interface AppStart {
  setting: AppSetting
  /** The goal's copy: its code, and the one folder besides its own where it can write. */
  copy: string
}

export interface WorkApps {
  /** Why no app can run here, or null. */
  unready(): string | null
  /** Resolves when it answers. Throws `AppError`; then nothing of it runs. */
  start(asked: AppStart, signal: AbortSignal): Promise<RunningApp>
  /** Ends what an earlier server left. */
  cleanUp(): Promise<void>
  close(): Promise<void>
}
/** It was started and didn't come up: twice in a row, and the goal waits for a person. */
export class AppFailed extends AppError {}
