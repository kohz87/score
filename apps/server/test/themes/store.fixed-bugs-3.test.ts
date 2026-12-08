import fc from 'fast-check'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { ThemeManifestSchema } from '@score/contract'
import { migrate, openDatabase, type ScoreDb } from '../../src/db/index.ts'
import { ThemeStore } from '../../src/themes/store.ts'

let home: string
let db: ScoreDb
let store: ThemeStore
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'score-themes-fb3-'))
  db = openDatabase(join(home, 'score.db'))
  migrate(db, fileURLToPath(new URL('../../migrations/', import.meta.url)))
  store = new ThemeStore(db, home)
})
afterEach(() => {
  db.close()
  rmSync(home, { recursive: true, force: true })
})

// G2 #7 (28867680): the etag of a theme covers asset bytes and licence files and never repeats, even after a delete
// and a reinstall of identical content, so a stale If-Match can't overwrite a changed package.
test('every install or reinstall of a theme gets an etag no earlier state had', () => {
  const manifest = ThemeManifestSchema.parse({ format: 1, id: 'seaside', name: 'Seaside' })
  const step = fc.record({
    remove: fc.boolean(),
    asset: fc.stringMatching(/^[a-z]{0,6}$/),
    licence: fc.option(fc.stringMatching(/^[A-Za-z0-9 ]{0,8}$/), { nil: undefined }),
  })
  fc.assert(
    fc.property(fc.array(step, { minLength: 2, maxLength: 8 }), (steps) => {
      store.remove('seaside')
      const seen = new Set<string>()
      for (const s of steps) {
        if (s.remove) store.remove('seaside')
        store.storeImported(
          manifest,
          'a{color:red}',
          new Map([['img/a.png', Buffer.from(s.asset)]]),
          s.licence === undefined ? {} : { LICENSE: s.licence },
        )
        const etag = store.detail('seaside')!.etag
        expect(seen.has(etag)).toBe(false)
        seen.add(etag)
      }
    }),
    { numRuns: 25 },
  )
})
