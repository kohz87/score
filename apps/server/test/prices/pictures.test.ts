import fc from 'fast-check'
import { expect, test } from 'vitest'
import { acceptPrices } from '../../src/domain/prices/accept.ts'
import { parsePriceList, type PriceRow } from '../../src/domain/prices/parse.ts'
import { createPriceStore } from '../../src/domain/prices/store.ts'
import { addProvider, database, iso, listText, NOW, row } from './prices-helpers.ts'

// Whether a model takes pictures (RT.R6-8): the person's word, else the list's, else no.

const priced = { cost: { input: 1, output: 2 } }
const rowsOf = (text: string): PriceRow[] => {
  const parsed = parsePriceList(text)
  if (!parsed.ok) throw new Error(parsed.reason)
  return parsed.rows
}
const listed = (input: unknown) =>
  rowsOf(listText([], { other: { models: { m: { ...priced, modalities: { input } } } } }))[0]!

test('the list says yes only by its own word; anything else is not known, and never drops the price', () => {
  expect(listed(['text', 'image']).pictures).toBe(true)
  expect(listed(['text']).pictures).toBe(false)
  fc.assert(
    fc.property(fc.anything(), (input) => {
      const said = (() => {
        try {
          return listed(input)
        } catch {
          return null
        }
      })()
      // What JSON can't hold makes no list at all.
      if (said === null) return
      const known = JSON.parse(JSON.stringify({ input })) as { input?: unknown }
      const yes = Array.isArray(known.input) && known.input.includes('image')
      if (said.pictures) expect(yes).toBe(true)
      expect(said.inputUsd).toBe(1)
    }),
    { numRuns: 200 },
  )
})

test('an odd price is held back, what the model takes is not', () => {
  const old = [row({ inputUsd: 1, pictures: false })]
  const judged = acceptPrices(old, [row({ inputUsd: 90, pictures: true })]) // prettier-ignore
  expect(judged).toMatchObject({ ok: true, rows: [{ inputUsd: 1, pictures: true, held: true }] })
})

test('the person’s word comes first and stays when only a price is changed; not known is no', () => {
  const db = database()
  const store = createPriceStore(db)
  addProvider(db, 'main', 'none')
  const save = (sha: string, ...rows: PriceRow[]) =>
    store.saveList('models.dev', sha, { ok: true, rows: rows.map((r) => ({ ...r, held: false })) }, iso(NOW)) // prettier-ignore
  const takes = (model = 'made-up-large') => store.takesPictures('main', model)

  save('one', row())
  expect(takes()).toBe(false)
  // The same text, read by a Score that keeps more of it, is stored again, once.
  save('one', row({ pictures: true }))
  expect(takes()).toBe(true)
  save('one', row({ pictures: true }))
  expect(db.sqlite.prepare('SELECT count(*) AS n FROM price_versions').get()).toEqual({ n: 2 })
  expect([takes('nobody-knows'), store.takesPictures('gone', 'made-up-large')]).toEqual([false, false]) // prettier-ignore

  const price = { model: 'made-up-large', inputUsd: 1, outputUsd: 2, cacheReadUsd: null, cacheWriteUsd: null } // prettier-ignore
  store.savePersonPrice('main', price, iso(NOW))
  expect(takes()).toBe(true)
  store.savePersonPrice('main', { ...price, pictures: false }, iso(NOW + 1))
  expect(takes()).toBe(false)
  store.savePersonPrice('main', { ...price, inputUsd: 3 }, iso(NOW + 2))
  expect(takes()).toBe(false)
  store.savePersonPrice('main', { ...price, pictures: true }, iso(NOW + 3))
  expect(takes()).toBe(true)
})
