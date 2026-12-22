import { expect, test } from 'vitest'
import {
  CopySourcesSchema,
  ImportedFromSchema,
  TakenSchema,
  type HermesSource,
} from '../../src/domain/hermes-copy/types.ts'

// R7-1b: the copy can only ask Hermes. The proof is the typecheck: a new member, another argument (nothing but the agent's id
// can be handed over) or an answer that isn't a promise of data doesn't compile here.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false
type HasFunction<T> = T extends (...args: never) => unknown
  ? true
  : T extends readonly (infer E)[]
    ? HasFunction<E>
    : T extends object
      ? true extends { [K in keyof T]: HasFunction<T[K]> }[keyof T]
        ? true
        : false
      : false
type OnlyReads<S> = {
  [K in keyof S]: S[K] extends (...args: infer A) => Promise<infer R>
    ? [Same<A, [id: string]>, HasFunction<R>] extends [true, false]
      ? true
      : false
    : false
}[keyof S]
const members: Same<
  keyof HermesSource,
  'texts' | 'model' | 'notes' | 'skills' | 'jobs' | 'tasks' | 'extras'
> = true
const reads: Same<OnlyReads<HermesSource>, true> = true
// The check itself catches what it is for.
const catches: [
  OnlyReads<{ save(id: string, text: string): Promise<null> }>,
  OnlyReads<{ open(id: string): Promise<{ write: () => void }[]> }>,
] = [false, false]

test('what the copy gets of Hermes only reads', () => {
  expect([members, reads, ...catches]).toEqual([true, true, false, false])
})

test('what a move stores of itself holds ids and digests, never a text', () => {
  const source = { part: 'notes', digest: 'a'.repeat(64), bytes: 12 }
  expect(CopySourcesSchema.parse([source])).toEqual([source])
  expect(CopySourcesSchema.safeParse([{ ...source, text: 'x' }]).success).toBe(false)
  const taken = { notes: ['m-1'], skills: [], jobs: ['rj_1'], tasks: [{ id: 'st_1', revision: 1 }] }
  expect(TakenSchema.parse(taken)).toEqual(taken)
  expect(TakenSchema.safeParse({ ...taken, texts: ['x'] }).success).toBe(false)
  expect(ImportedFromSchema.safeParse({ copy: 'first', persona: 'x' }).success).toBe(false)
})
