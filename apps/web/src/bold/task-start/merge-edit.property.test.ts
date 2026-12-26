import fc from 'fast-check'
import { expect, test } from 'vitest'
import { editPatch, mergeEdit, type EditForm } from './merge-edit.ts'

// Decision 229: an edit in one window never silently writes over another.

const word = fc.constantFrom('a', 'b', 'c')
const form = fc.record({ title: word, body: word, assignee: word, check: fc.boolean() })
const FIELDS = ['title', 'body', 'assignee', 'check'] as const

test('after a merge only the person’s own words are sent, and a field both changed is named', () => {
  fc.assert(
    fc.property(form, form, form, (mine: EditForm, base: EditForm, fresh: EditForm) => {
      const { form: next, both } = mergeEdit(mine, base, fresh)
      const patch = editPatch(next, fresh)
      let told = 0
      for (const field of FIELDS) {
        const [touched, changed] = [mine[field] !== base[field], fresh[field] !== base[field]]
        expect(next[field]).toBe(touched ? mine[field] : fresh[field])
        // What only somebody else changed is never sent back to what it was.
        if (!touched) expect(patch).not.toHaveProperty(field)
        if (touched && changed && mine[field] !== fresh[field]) told += 1
      }
      expect(both).toHaveLength(told)
    }),
  )
})
