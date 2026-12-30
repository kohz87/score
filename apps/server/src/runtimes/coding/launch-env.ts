import type { CodingDriver } from './types.ts'

// How many agents of its own a program may run at once (decision 270). It reads the number from its environment; what a person or a
// project put into the program's own settings under that name would replace it there, so the settings that Score hands over in a
// chat say it too. Those of an orchestration's worker don't: they are a part of what the person approved.

type Env = Readonly<Record<string, string>>

/** Nothing for a program that takes no such number. */
export const atOnceEnv = ({ atOnceAs }: Pick<CodingDriver, 'atOnceAs'>, limit: number): Env =>
  atOnceAs ? { [atOnceAs]: String(limit) } : {}

/** `clean` is all that comes from outside (`buildChildEnv`); what Score sets itself comes after it. */
export const launchEnv = (
  clean: Env,
  driver: Pick<CodingDriver, 'runEnv' | 'stepsEnv'>,
  own: { long: Env | undefined; keepsSteps: boolean; atOnce: Env; box: { env: Env } | null },
): Record<string, string> => ({
  ...{ ...clean, ...(own.long ?? driver.runEnv) },
  ...(own.keepsSteps ? driver.stepsEnv : {}),
  ...own.atOnce,
  // The shell of the turn's closed box (decision 266).
  ...own.box?.env,
})

export const settingsWith = (content: string, env: Env): string =>
  JSON.stringify({ ...(JSON.parse(content) as object), env }, null, 2)

/** A chat's settings. In a file of their own: the other one is a part of what was approved for a worker. */
export const chatSettings = (
  settings: { name: string; content: string } | undefined,
  env: Env,
): { name: string; content: string } | undefined =>
  settings && Object.keys(env).length > 0
    ? { name: `chat-${settings.name}`, content: settingsWith(settings.content, env) }
    : settings
