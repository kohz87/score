import type { WorkApp, WorkAppPut, WorkApps } from '@score/contract'

// The words and the form of the app that agents look at in long work (decision 250).

/** The card's one line. */
export function appWords({ folders }: WorkApps): { isSet: boolean; short: string } {
  const set = folders.filter(({ app }) => app !== null)
  if (set.length === 0) return { isSet: false, short: 'Say how it starts' }
  if (folders.length === 1) return { isSet: true, short: set[0]!.app!.command }
  return { isSet: true, short: `${set.length} of ${folders.length} folders` }
}

export interface AppValue {
  key: number
  name: string
  /** Null: the one that Score keeps. */
  value: string | null
}
export interface AppCommand {
  key: number
  command: string
  onlyNew: boolean
}
export interface AppForm {
  command: string
  address: string
  values: AppValue[]
  /** The variable that gets the address of a PostgreSQL beside it; null: it has none. */
  database: string | null
  prepare: AppCommand[]
}
export const nextKey = (rows: readonly { key: number }[]): number =>
  Math.max(-1, ...rows.map(({ key }) => key)) + 1
export const formOf = (app: WorkApp | null): AppForm => ({
  command: app?.command ?? '',
  address: app?.address ?? 'http://localhost:3000',
  values: (app?.values ?? []).map((name, key) => ({ key, name, value: null })),
  database: app?.database ?? null,
  prepare: (app?.prepare ?? []).map((one, key) => ({ key, ...one })),
})
/** Empty rows are left out. Null: something is missing. */
export function putOf(form: AppForm, folder: string, password: string): WorkAppPut | null {
  const rows = form.values.filter(({ name, value }) => name.trim() !== '' || value)
  if (form.command.trim() === '' || form.address.trim() === '' || password === '') return null
  if (form.database?.trim() === '') return null
  if (rows.some(({ name, value }) => name.trim() === '' || value === '')) return null
  return {
    ...{ folder, command: form.command.trim(), address: form.address.trim(), password },
    values: rows.map(({ name, value }) => ({
      name: name.trim(),
      ...(value === null ? {} : { value }),
    })),
    database: form.database?.trim() ?? null,
    prepare: form.prepare
      .filter(({ command }) => command.trim() !== '')
      .map(({ command, onlyNew }) => ({
        command: command.trim(),
        onlyNew: onlyNew && form.database !== null,
      })),
  }
}
