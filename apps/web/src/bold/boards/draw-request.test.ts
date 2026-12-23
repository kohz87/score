import { expect, test } from 'vitest'
import { drawRequest } from './draw-request.ts'

const board = { id: '5f0c5a0e-6f0a-4c53-9a53-0d2b8f3c1a11', name: 'Release 2.4 plan' }

test('the message names the board as a person and as a tool knows it, then what was asked', () => {
  expect(drawRequest(board, ' Add the steps after launch\n')).toBe(
    "On the board 'Release 2.4 plan' (`5f0c5a0e-6f0a-4c53-9a53-0d2b8f3c1a11`): Add the steps after launch",
  )
})

test('a request of several lines stays as it was written', () => {
  expect(drawRequest(board, 'Add:\n- one\n- two')).toMatch(/: Add:\n- one\n- two$/)
})
