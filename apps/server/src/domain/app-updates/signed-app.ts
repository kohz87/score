import { AppNewestSchema } from '@score/contract'
import { z } from 'zod'
import { apkParts, entryOf } from './apk-file.ts'
import { signerOf } from './apk-signature.ts'
import { Unclear } from './bytes.ts'

/** The name under which Android installs it (`score.applicationId` in apps/android/gradle.properties). */
export const APP_ID = 'app.score.companion'
/** The build writes it from the same settings as the app's manifest (`appFacts` in apps/android/app/build.gradle.kts). */
const FACTS = 'assets/score-app.json'

const FactsSchema = AppNewestSchema.pick({ build: true, version: true }).extend({
  app: z.literal(APP_ID),
  /** The `APP_LEVEL` that it can't do without. */
  needs: z.int().positive(),
})
export type AppFacts = Omit<z.infer<typeof FactsSchema>, 'app'>

/** `strange`: not signed by this key, or not clearly. `other`: signed by it, and not a Score app that says what it is. */
export type SignedApp = { ok: true; facts: AppFacts } | { ok: false; why: 'strange' | 'other' }

/** What a file says of itself, believed only because all of it is signed by the one who has the key. */
export function signedApp(apk: Buffer, key: string): SignedApp {
  try {
    const parts = apkParts(apk)
    if (signerOf(parts) !== key) return { ok: false, why: 'strange' }
    const facts = factsIn(() => entryOf(parts, FACTS, 4096).toString())
    return facts ? { ok: true, facts } : { ok: false, why: 'other' }
  } catch (error) {
    if (error instanceof Unclear) return { ok: false, why: 'strange' }
    throw error
  }
}
function factsIn(read: () => string): AppFacts | null {
  try {
    const { build, version, needs } = FactsSchema.parse(JSON.parse(read()))
    return { build, version, needs }
  } catch {
    return null
  }
}
