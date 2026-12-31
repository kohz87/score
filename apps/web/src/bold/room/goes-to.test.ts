import type { AgentSummary } from '@score/contract'
import { expect, test } from 'vitest'
import { goesTo } from './goes-to.ts'

const agents = ['lead', 'builder', 'reviewer'].map((id) => ({ id }) as AgentSummary)
const of = (text: string, to: string[] = []) => goesTo({ text, to, subject: 'lead' }, agents)

test('a message goes to those it names, and else to whom the chat is with', () => {
  expect(of('What is next?')).toEqual({ to: [], subjectId: 'lead' })
  expect(of('@builder what is next?')).toEqual({ to: ['builder'], subjectId: 'builder' })
  expect(of('@builder and @reviewer', ['reviewer'])).toEqual({
    ...{ to: ['reviewer', 'builder'], subjectId: 'reviewer' },
  })
  // Nobody here has that name.
  expect(of('mail@builder.example @somebody')).toEqual({ to: [], subjectId: 'lead' })
})
