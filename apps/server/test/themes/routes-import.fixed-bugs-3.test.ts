import fc from 'fast-check'
import { expect, test } from 'vitest'
import { ThemeDetailSchema } from '@score/contract'
import { manifestJson, zipOf } from './helpers.ts'
import { call, fullPackage, headers, setupThemeRoutes, upload } from './routes-helpers.ts'

setupThemeRoutes()

// 9.4 #9 (7e4d7963): a conditional replace succeeds only with the theme's current etag (quotes allowed); any other
// etag is 409 etag_mismatch that carries the current one, and the theme stays as it was.
test('?replace=1 with If-Match: only the current etag replaces, any other value is refused unchanged', async () => {
  await upload(await fullPackage())
  const read = async () =>
    ThemeDetailSchema.parse((await call('GET', '/api/themes/seaside')).json())
  await fc.assert(
    fc.asyncProperty(
      fc.stringMatching(/^[0-9a-f]{1,64}$/),
      fc.boolean(),
      fc.stringMatching(/^[A-Za-z]{1,8}$/),
      async (bogus, quoted, name) => {
        const before = await read()
        const zip = await zipOf({ 'theme.json': manifestJson({ name }) })
        const header = (etag: string) => ({ ...headers, 'if-match': quoted ? `"${etag}"` : etag })
        if (bogus !== before.etag) {
          const refused = await upload(zip, '?replace=1', header(bogus))
          expect(refused.statusCode).toBe(409)
          expect(refused.json()).toMatchObject({
            error: { code: 'etag_mismatch', details: { etag: before.etag } },
          })
          expect(await read()).toEqual(before)
        }
        const accepted = await upload(zip, '?replace=1', header(before.etag))
        expect(accepted.statusCode).toBe(201)
        expect((await read()).summary.name).toBe(name)
      },
    ),
    { numRuns: 12 },
  )
})
