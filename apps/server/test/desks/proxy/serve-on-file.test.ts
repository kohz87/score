import { mkdtempSync, statSync, writeFileSync, existsSync } from 'node:fs'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { createDeskProxy } from '../../../src/desks/proxy/desk-proxy.ts'
import { serveOnFile } from '../../../src/desks/proxy/serve-on-file.ts'
import { fakeNet, page } from '../../net/pinned-helpers.ts'
import { connectTo, get } from './proxy-helpers.ts'

const place = () => join(mkdtempSync(join(tmpdir(), 'px-')), 'proxy.sock')

test('the socket is a file only its owner can use, and it goes when the desk closes', async () => {
  const path = place()
  const { close } = await serveOnFile(path, (socket) => socket.end('hello'))
  expect(statSync(path).mode & 0o777).toBe(0o600)
  const got = await new Promise((resolve) =>
    connect(path).once('data', (piece) => resolve(piece.toString())),
  )
  expect(got).toBe('hello')
  await close()
  expect(existsSync(path)).toBe(false)
})

test('a file that is no socket stays, and is an error', async () => {
  const path = place()
  writeFileSync(path, 'mine')
  await expect(serveOnFile(path, () => {})).rejects.toThrow('EADDRINUSE')
  expect(statSync(path).size).toBe(4)
})

test('the proxy behind a real file socket: a page, a tunnel, and the end of the desk', async () => {
  const path = place()
  const { net } = fakeNet({ answer: page('hello') })
  const proxy = createDeskProxy({ net, ownHosts: [], asked: () => true, allowPort: () => false })
  await proxy.listen('builder', path)
  const dial = (bytes: string) => {
    const socket = connect(path)
    const one = { socket, got: '', closed: new Promise((resolve) => socket.once('close', resolve)) }
    socket.on('error', () => {})
    socket.on('data', (piece) => (one.got += piece.toString()))
    socket.write(bytes)
    return one
  }
  const plain = dial(get('http://pages.example/'))
  await plain.closed
  expect(plain.got).toMatch(/^HTTP\/1\.1 200 OK[^]*hello$/)
  const tunnel = dial(connectTo('pages.example:443'))
  await expect.poll(() => tunnel.got).toContain('200 Connection established')
  tunnel.socket.write('GET / HTTP/1.1\r\n\r\n')
  await expect.poll(() => tunnel.got).toMatch(/hello$/)
  const start = performance.now()
  await proxy.close('builder')
  await tunnel.closed
  expect(performance.now() - start).toBeLessThan(1000)
  expect(existsSync(path)).toBe(false)
})
