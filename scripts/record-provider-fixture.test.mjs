import { readdirSync, readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { cleanBody } from './record-provider-fixture.mjs'

const KEY = 'made-up-key-for-tests-0001'
const folder = 'apps/server/test/fixtures/providers'

test('ids, accounts, times and signatures are gone; what the reply says stays', () => {
  const event = {
    id: 'resp_abc123',
    item_id: 'msg_1',
    created: 1799999999,
    user: 'person',
    system_fingerprint: 'fp_1',
    signature: 'c2lnbmF0dXJl',
    usage: { prompt_tokens: 3, cost: 0.01 },
    text: 'Good morning, someone@example.com',
    error: { message: 'Limit for org-abcdef123456 reached', code: 'rate_limit_exceeded' },
  }
  const body = `: note\nid: 77\ndata: ${JSON.stringify(event)}\n\ndata: {"item_id":"msg_1"}\n\ndata: [DONE]\n\n`
  const lines = cleanBody(body, KEY).split('\n')
  expect(JSON.parse(lines[0].slice(6))).toEqual({
    id: 'id-1',
    item_id: 'id-2',
    created: 1700000000,
    signature: 'removed',
    usage: { prompt_tokens: 3, cost: 0.01 },
    text: 'Good morning, removed',
    error: { message: 'Limit for removed reached', code: 'rate_limit_exceeded' },
  })
  expect(lines.slice(1)).toEqual(['', 'data: {"item_id":"id-2"}', '', 'data: [DONE]', '', ''])
})

test('a body that can’t be read, or still holds the key, gives no fixture', () => {
  expect(() => cleanBody('data: {"cut": tru\n\n', KEY)).toThrow()
  expect(() => cleanBody(`data: {"text":"${KEY}"}\n\n`, KEY)).toThrow('nothing was written')
  expect(() => cleanBody(`{"error":{"message":"${KEY}"}}`, KEY)).toThrow('nothing was written')
})

test('cleaning a clean fixture again changes nothing', () => {
  for (const kind of readdirSync(folder))
    for (const name of readdirSync(`${folder}/${kind}`)) {
      if (name === 'README.md' || name === 'bad-json.sse') continue
      const once = cleanBody(readFileSync(`${folder}/${kind}/${name}`, 'utf8'), KEY)
      expect([name, cleanBody(once, KEY)]).toEqual([name, once])
    }
})
