import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { protectedClasses } from '../themes/protected-surfaces.ts'

// RT.U1-4: where the chat list is hidden, the picker is what names the chat that needs you.
test('the chat picker is protected and wears Score’s own colours under a custom look', () => {
  expect(protectedClasses).toContain('bold-chat-select')
  const css = readFileSync(join(__dirname, 'protected-setup.css'), 'utf8')
  expect(css).toMatch(
    /\.bold-chat-select\[data-protected\]\s+:is\(optgroup, option\) \{[^}]*background-color: #ececf1 !important;[^}]*color: #12131a !important;/,
  )
})
