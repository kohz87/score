import fc from 'fast-check'
import { expect, test } from 'vitest'
import { claudeDenyRules, createClaudeParser } from '../../src/runtimes/coding/claude.ts'
import { createCodexParser } from '../../src/runtimes/coding/codex.ts'
import { fixtureLines } from './coding-fixtures.ts'
import { agentMessage, codexLine, turnCompleted } from './coding-drivers-helpers.ts'

// fix-argon A2 (932c9950): anything the model says after Claude Code's result contradicts the verdict already given.
const lateText = (content: unknown) =>
  JSON.stringify({ type: 'assistant', message: { role: 'assistant', content } })

test('non-empty assistant activity after the result is loss; an empty message is not', () => {
  fc.assert(
    fc.property(fc.string({ minLength: 1, maxLength: 30 }), fc.boolean(), (text, asBlocks) => {
      const lost = createClaudeParser('/work')
      fixtureLines('claude-basic').forEach((line) => lost.parse(line))
      expect(lost.lossReason?.()).toBeNull()
      lost.parse(lateText(asBlocks ? [{ type: 'text', text }] : text))
      expect(lost.lossReason?.()).toBeTruthy()
      const quiet = createClaudeParser('/work')
      fixtureLines('claude-basic').forEach((line) => quiet.parse(line))
      quiet.parse(lateText(asBlocks ? [] : ''))
      expect(quiet.lossReason?.()).toBeNull()
    }),
    { numRuns: 30 },
  )
})

// fix-argon A2 (932c9950), Codex side: a tool item after turn.completed is loss, whatever its id or command.
test('a Codex command or file item after the turn ended is loss; before the end it is not', () => {
  fc.assert(
    fc.property(
      fc.stringMatching(/^[a-z][a-z0-9]{0,7}$/),
      fc.string({ minLength: 1, maxLength: 20 }),
      (id, command) => {
        const item = codexLine({
          type: 'item.completed',
          item: { id, type: 'command_execution', command, status: 'completed', exit_code: 0 },
        })
        const early = createCodexParser()
        ;[item, agentMessage('m1', 'Final.'), turnCompleted].forEach((l) => early.parse(l))
        expect(early.lossReason?.() ?? null).toBeNull()
        const late = createCodexParser()
        ;[agentMessage('m1', 'Final.'), turnCompleted, item].forEach((l) => late.parse(l))
        expect(late.lossReason?.()).toBeTruthy()
      },
    ),
    { numRuns: 30 },
  )
})

// fix-argon A5 (4dd133da): every file tool of Claude Code is denied for every protected folder and file, not just
// Read and Edit.
test('deny rules name Read, Grep, Glob, Edit, Write and NotebookEdit for every pattern', () => {
  fc.assert(
    fc.property(
      fc.uniqueArray(fc.stringMatching(/^home\/[a-z]{1,6}\/\.[a-z]{1,6}$/), { maxLength: 4 }),
      fc.uniqueArray(fc.stringMatching(/^home\/[a-z]{1,6}\/[a-z]{1,6}\.key$/), { maxLength: 3 }),
      (folders, files) => {
        const rules = claudeDenyRules(
          folders.map((f) => `/${f}`),
          files.map((f) => `/${f}`),
        )
        const patterns = folders.length + files.length + 1 // plus the .env* pattern
        expect(rules).toHaveLength(6 * patterns)
        for (const tool of ['Read', 'Grep', 'Glob', 'Edit', 'Write', 'NotebookEdit'])
          expect(rules.filter((r) => r.startsWith(`${tool}(`))).toHaveLength(patterns)
      },
    ),
    { numRuns: 30 },
  )
})
