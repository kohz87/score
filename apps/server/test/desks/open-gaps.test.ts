import { join } from 'node:path'
import { ProfileNameSchema } from '@score/contract'
import { expect, test } from 'vitest'
import { deskPlace, prepareDesk } from '../../src/desks/desk-folder.ts'
import { SHARED_DESK } from '../../src/desks/types.ts'
import { checkRoot } from '../../src/workspace/policy.ts'
import { shortFolder } from './made-up.ts'

// What still has to be closed where the desks are joined (RT.R6-7, RT.R6-8). When one of these fails, a gap was closed:
// change its row in docs/invariants/v2-runtime.md, and turn the test round.

test('R6-3f: an agent may be called as the shared browser is, and would then get its desk', () => {
  expect(ProfileNameSchema.safeParse(SHARED_DESK).success).toBe(true)
})

test('R6-3g: the folder of a desk, sign-ins included, may be an agent’s workspace unless the rules name it', async () => {
  const base = shortFolder()
  const place = deskPlace(base, SHARED_DESK, [])
  prepareDesk(base, place)
  const policy = { home: '/made/up', forbidden: [] }
  for (const folder of [base, place.profile])
    expect(await checkRoot(folder, policy)).toMatchObject({ ok: true })
  // This closes it. The desks' own list of forbidden folders must stay without it.
  const closed = { ...policy, alsoForbidden: [join(base, 'desks')] }
  for (const folder of [base, place.profile])
    expect(await checkRoot(folder, closed)).toMatchObject({ ok: false })
})
