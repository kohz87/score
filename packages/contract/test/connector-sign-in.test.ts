import { expect, test } from 'vitest'
import { canReturnTo, GOOGLE_RIGHTS } from '../src/index.ts'

// Which addresses of Score a service can send a person back to (RT.R3-10).
test.each([
  ['http://127.0.0.1:8740', true, true],
  ['http://localhost:9000', true, true],
  ['http://[::1]:8740', true, true],
  ['https://score.example.ts.net', true, true],
  ['https://192.168.1.20:8740', true, false],
  ['https://score.local', true, false],
  ['https://score', true, false],
  ['http://192.168.1.20:8740', false, false],
  ['http://score.example.com', false, false],
  ['null', false, false],
])('%s: any service %s, Google %s', (origin, service, google) => {
  expect([canReturnTo(origin, 'service'), canReturnTo(origin, 'google')]).toEqual([service, google])
})

test('no tick asks Google for a scope that isn’t in its guide for these connectors', () => {
  const scopes = new Set(Object.values(GOOGLE_RIGHTS).flatMap((right) => [...right.scopes]))
  expect([...scopes].map((scope) => scope.replace('https://www.googleapis.com/auth/', '')).sort())
    .toEqual([
      ...['calendar.calendarlist.readonly', 'calendar.events', 'calendar.events.freebusy'],
      ...['calendar.events.readonly', 'gmail.compose', 'gmail.modify', 'gmail.readonly'],
    ]) // prettier-ignore
})
