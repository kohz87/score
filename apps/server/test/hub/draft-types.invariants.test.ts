import type { StreamEvent } from '@score/contract'
import { expect, expectTypeOf, test } from 'vitest'
import type { DomainEventDraft } from '../../src/hub/index.ts'

// PROVEN (types): the only thing the server can append to the event log is a DomainEventDraft, and the compiler
// checks that its `type` is a contract stream event type and its `data` is that type's payload. A draft with a made-up
// type or a payload of the wrong shape does not compile (pnpm typecheck covers this file).
test('a domain event draft is exactly a contract event without its envelope', () => {
  expectTypeOf<DomainEventDraft['type']>().toEqualTypeOf<StreamEvent['type']>()
  expectTypeOf<Extract<DomainEventDraft, { type: 'message.deleted' }>['data']>().toEqualTypeOf<
    Extract<StreamEvent, { type: 'message.deleted' }>['data']
  >()
  // @ts-expect-error a type that the contract does not know
  const unknownType: DomainEventDraft = { type: 'message.vanished', data: {} }
  // @ts-expect-error a payload that is not the type's payload
  const wrongData: DomainEventDraft = { type: 'message.deleted', data: { roomId: 1 } }
  expect([unknownType, wrongData]).toHaveLength(2)
})
