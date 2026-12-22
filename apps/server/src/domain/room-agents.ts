import type { DatabaseSync } from 'node:sqlite'
import { capabilitiesOf } from '../engines/engine-of.ts'

/**
 * Whether the agent's engine lets it be in a room with others, and so act there (its turns get an exchange capability). The
 * contract's table of capabilities decides alone. An agent of an engine that isn't run any more stays where it is.
 */
export const joinsRooms = (sqlite: DatabaseSync, agentId: string): boolean =>
  capabilitiesOf(sqlite, agentId)?.rooms ?? true

/** Why agents can't be put in a room, as the person reads it. */
export const DIRECT_ONLY = (names: readonly string[]): string =>
  names.length === 1
    ? `${names[0]} works in its Direct chat only for now.`
    : `${names.slice(0, -1).join(', ')} and ${names.at(-1)} work in their Direct chats only for now.`
