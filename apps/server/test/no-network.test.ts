import { expect, test } from 'vitest'
import { loopbackFetch } from './helpers/loopback-fetch.ts'

test('the global fetch throws in every server test, and loopbackFetch leaves this machine for nobody (13 #23)', async () => {
  expect(() => fetch('http://127.0.0.1:1/')).toThrow('A test called the global fetch')
  await expect(loopbackFetch('https://api.example/')).rejects.toThrow('on this machine only')
})
