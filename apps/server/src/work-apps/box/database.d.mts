import type { ChildProcess } from 'node:child_process'

// For the tests: the box runs `database.mjs` as it is.
export class DataBroken extends Error {}
export function startDatabase(
  plan: {
    bin: string
    libs: string | null
    folder: string
    boot: string
    port: number
    fresh: boolean
  },
  address: string,
): Promise<{ child: ChildProcess; isNew: boolean; filled(): void }>
