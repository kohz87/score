import { PROFILE_TEXT_MAX_BYTES, PROFILE_TEXT_WARN_BYTES, type ProfileText } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { ApiError } from '../../data/api.ts'
import {
  isChanged,
  keepMine,
  NO_DRAFT,
  putBack,
  refused,
  saved,
  shownText,
  sizeNote,
  takeTheirs,
  theirsOf,
  type,
  type TextDraft,
} from './profile-text.ts'

// R2-13l: two people (or two tabs) with one text, in any order of typing, saving and choosing. The server takes a text only
// on top of the revision it holds.
type Step = {
  who: 0 | 1
  what: 'type' | 'save' | 'mine' | 'theirs' | 'back' | 'read'
  word: number
}

test('two editors of one text: nothing typed is lost without a choice, and no save covers an unseen text', () => {
  const step: fc.Arbitrary<Step> = fc.record({
    who: fc.constantFrom(0 as const, 1 as const),
    what: fc.constantFrom('type', 'save', 'mine', 'theirs', 'back', 'read'),
    word: fc.nat(3),
  })
  fc.assert(
    fc.property(fc.array(step, { minLength: 10, maxLength: 40, size: 'max' }), (steps) => {
      let server: ProfileText = { text: 'start', revision: 0 }
      const editors = [0, 1].map(() => ({
        draft: NO_DRAFT as TextDraft,
        cache: server,
        seen: new Set([0]),
      }))
      steps.forEach(({ who, what, word }, at) => {
        const me = editors[who]!
        const before = shownText(me.draft, me.cache)
        const wasChanged = isChanged(me.draft, me.cache)
        if (what === 'type') me.draft = type(me.draft, me.cache, `text ${word} of ${who} at ${at}`)
        // The page reads the stored text again, as after a stream event or a focus.
        if (what === 'read') me.cache = server
        if (what === 'mine') me.draft = keepMine(me.draft)
        if (what === 'theirs') {
          const { typed, theirs } = me.draft
          me.draft = takeTheirs(me.draft)
          if (theirs) {
            expect(shownText(me.draft, me.cache)).toBe(theirs.text)
            expect(shownText(putBack(me.draft), me.cache)).toBe(typed)
          }
        }
        if (what === 'back') me.draft = putBack(me.draft)
        if (what === 'save' && wasChanged && me.draft.theirs === null) {
          const { typed, base } = me.draft
          if (base === server.revision) {
            // Whatever it replaces was on this person's screen.
            expect(me.seen.has(server.revision)).toBe(true)
            server = { text: typed!, revision: base + 1 }
            me.cache = server
            me.draft = saved(me.draft, typed!, server)
            me.seen.add(server.revision)
          } else me.draft = refused(me.draft, server)
          expect(shownText(me.draft, me.cache)).toBe(typed)
        }
        if (me.draft.theirs) me.seen.add(me.draft.theirs.revision)
        // The stored text is on the screen only while nothing typed covers it.
        if (me.draft.typed === null) me.seen.add(me.cache.revision)
        // Only typing, choosing the stored text or putting mine back changes what stands in a field with typed text.
        if (wasChanged && !['type', 'theirs', 'back'].includes(what))
          expect(shownText(me.draft, me.cache)).toBe(before)
      })
    }),
    { numRuns: 500 },
  )
})

test('what was typed while a save ran stays, on top of the new revision', () => {
  const stored = { text: 'one', revision: 1 }
  const draft = type(type(NO_DRAFT, { text: '', revision: 0 }, 'one'), stored, 'one and two')
  expect(saved(draft, 'one', stored)).toMatchObject({ typed: 'one and two', base: 1 })
  expect(saved(type(NO_DRAFT, stored, 'one'), 'one', stored)).toBe(NO_DRAFT)
})

test('only a conflict carries the stored text', () => {
  const now = { text: 'theirs', revision: 3 }
  expect(theirsOf(new ApiError(409, 'conflict', 'x', now))).toEqual(now)
  expect(theirsOf(new ApiError(409, 'conflict', 'x', null))).toBeNull()
  expect(theirsOf(new ApiError(400, 'bad_request', 'x', now))).toBeNull()
  expect(theirsOf(new TypeError('lost'))).toBeNull()
})

test('the size note counts bytes, not letters', () => {
  expect(sizeNote('a'.repeat(PROFILE_TEXT_WARN_BYTES))).toBeNull()
  expect(sizeNote('a'.repeat(PROFILE_TEXT_MAX_BYTES))).toMatchObject({ tooLong: false })
  expect(sizeNote('é'.repeat(PROFILE_TEXT_MAX_BYTES / 2 + 1))).toMatchObject({ tooLong: true })
})
