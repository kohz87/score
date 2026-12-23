import { afterEach, expect, test, vi } from 'vitest'
import { copyText, readClipboard } from './clipboard.ts'

afterEach(() => vi.unstubAllGlobals())

test('copyText uses the async clipboard when the page is a secure context', async () => {
  const writeText = vi.fn(async () => {})
  vi.stubGlobal('navigator', { clipboard: { writeText } })
  expect(await copyText('hermes auth add deepseek')).toBe(true)
  expect(writeText).toHaveBeenCalledWith('hermes auth add deepseek')
})

test('without navigator.clipboard (plain HTTP) it falls back to a selected textarea and execCommand', async () => {
  vi.stubGlobal('navigator', {})
  const exec = vi.fn(() => true)
  Object.defineProperty(document, 'execCommand', { value: exec, configurable: true })
  expect(await copyText('hermes auth add deepseek')).toBe(true)
  expect(exec).toHaveBeenCalledWith('copy')
  expect(document.querySelector('textarea')).toBeNull()
})

test('reports failure when no copy path works, so the UI can select the text instead', async () => {
  vi.stubGlobal('navigator', {})
  Object.defineProperty(document, 'execCommand', { value: () => false, configurable: true })
  expect(await copyText('x')).toBe(false)
})

test('readClipboard gives the text and the pictures, and null where the browser won’t hand them over', async () => {
  const item = (parts: Record<string, string>) => ({
    types: Object.keys(parts),
    getType: async (type: string) => ({ text: async () => parts[type]! }),
  })
  const read = vi.fn(async () => [
    item({ 'text/plain': 'a note', 'text/html': '<b>a note</b>' }),
    item({ 'image/png': 'bytes', 'application/pdf': 'left out' }),
  ])
  vi.stubGlobal('navigator', { clipboard: { read } })
  const found = await readClipboard()
  expect(found).toMatchObject({ text: 'a note', html: '<b>a note</b>' })
  expect(found!.files.map((file) => file.type)).toEqual(['image/png'])
  read.mockRejectedValueOnce(new Error('not allowed'))
  expect(await readClipboard()).toBeNull()
  vi.stubGlobal('navigator', {})
  expect(await readClipboard()).toBeNull()
})
