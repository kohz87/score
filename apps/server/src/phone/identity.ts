import type { DatabaseSync } from 'node:sqlite'
import type { Sealer } from '../auth/sealing.ts'
import { registerKnownSecret } from '../redact.ts'
import { newIdentity } from './certificate.ts'
import { doorOf, setIdentity } from './store.ts'

// Score's own key and certificate (decision 232). The key is sealed as every secret of Score is, and leaves this folder only into
// node:tls.

export interface Identity {
  certificate: string
  key: string
}
const FOR = 'phone-door-key'

/** `lost`: there is one that this computer can't open, for instance because the home was copied without its sealing key. */
export function identityOf(sqlite: DatabaseSync, sealer: Sealer): Identity | 'lost' | null {
  const { identity } = doorOf(sqlite)
  if (!identity) return null
  const key = sealer.unseal(identity.keySealed, FOR)
  if (key === null) return 'lost'
  keepOut(key)
  return { certificate: identity.certificate, key }
}
export function makeIdentity(sqlite: DatabaseSync, sealer: Sealer): Identity {
  const made = newIdentity()
  keepOut(made.key)
  setIdentity(sqlite, { certificate: made.certificate, keySealed: sealer.seal(made.key, FOR) })
  return made
}
/** The redactor finds it, as a whole and by its lines. */
function keepOut(key: string): void {
  registerKnownSecret(key.trim())
  for (const line of key.split('\n')) if (!line.startsWith('-----')) registerKnownSecret(line)
}
