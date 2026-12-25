import { randomUUID } from 'node:crypto'
import {
  closeSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  writeSync,
} from 'node:fs'
import { join } from 'node:path'

// A database that was put back from a backup, or a copied home, would bring back phones that the person has removed since, and a door
// they have shut (decision 232, review of A0). So each such change makes a new mark, in the database and in this file, which stands
// outside the home and is named after its path. When the two differ at the start, the database is an older one or another one.

export class DoorMark {
  readonly #path: string
  readonly #dir: string
  /** `scope` stands for the path of the home. `scripts/restore.mjs` takes the file away under the same name. */
  constructor(dir: string, scope: string) {
    this.#dir = dir
    this.#path = join(dir, `phone-door-${scope}`)
  }
  /** Null: there is none, or it can't be read, and then no mark is the right one. */
  read(): string | null {
    try {
      return readFileSync(this.#path, 'utf8')
    } catch {
      return null
    }
  }
  /** After the change is in the database: a crash in between leaves two marks that differ, and that locks out. */
  write(mark: string): void {
    mkdirSync(this.#dir, { recursive: true, mode: 0o700 })
    const temp = `${this.#path}.tmp`
    const file = openSync(temp, 'w', 0o600)
    try {
      writeSync(file, mark)
      fsyncSync(file)
    } finally {
      closeSync(file)
    }
    renameSync(temp, this.#path)
  }
}
export const newMark = (): string => randomUUID()
