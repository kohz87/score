import type { LinuxDesktopDriver } from '@score/contract'

/** What still has to be done before any agent can have a desktop. */
export type ToDo = Exclude<LinuxDesktopDriver['state'], 'ready'>

export const SAYS: Record<ToDo, string> = {
  not_set_up: 'Not set up yet',
  downloading: 'Downloading…',
  failed: 'Couldn’t be set up',
}
export const OPENS: Record<ToDo, string> = {
  not_set_up: 'Set up',
  downloading: 'Show',
  failed: 'Try again',
}

export const megabytes = (bytes: number): number => Math.floor(bytes / 1_000_000)
export const programOf = ({ version }: LinuxDesktopDriver): string => `Cua Driver ${version}`
export const sizeOf = ({ bytes }: LinuxDesktopDriver): string => `${megabytes(bytes)} MB`

/** "Atlas", "Atlas and Birch", "Atlas, Birch and 3 more". */
export function namesOf(names: readonly string[]): string {
  const shown = names.length > 3 ? [...names.slice(0, 2), `${names.length - 2} more`] : names
  return new Intl.ListFormat('en-GB', { type: 'conjunction' }).format(shown)
}
