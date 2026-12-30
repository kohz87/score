import * as fc from 'fast-check'
import { expect, test } from 'vitest'
import { judgeWithBox } from '../../src/runtimes/coding/agent-box/judge.ts'
import type { AskReason } from '../../src/runtimes/coding/asks/ask-session.ts'
import { withReason } from '../../src/runtimes/coding/asks/reason.ts'
import { questionBox } from '../../src/runtimes/coding/agent-box/turn-box.ts'

// AB-7: a yes for a command in the box is never a yes for the same command outside it.

const folder = '/work/project'
const box = questionBox({
  ...{
    folder,
    own: [],
    token: 'own',
    passes: '/work/passes',
    mark: 'made-up',
    configDir: '/work/none',
  },
  door: { canOpen: true, isOpen: () => false, open: () => Promise.resolve() },
})
const at = {
  ...{ folder, never: [], contentOf: () => null },
  kept: { folders: [], files: [], settings: [], home: '/work', real: (path: string) => path },
}
const judged = (command: string, leaves: boolean) => {
  const question = box.read({
    ...{ tool: 'Bash', toolUseId: 't1' },
    input: { command, ...(leaves ? { dangerouslyDisableSandbox: true } : {}) },
    why: { kind: 'hook', words: 'Look first.' },
  })
  return judgeWithBox(box, question, at)
}

test('the same command has another card inside the box than outside it', () => {
  fc.assert(
    fc.property(fc.stringMatching(/^[a-z]{1,8}( [a-z0-9]{1,8}){0,4}$/), (words) => {
      const [inside, outside] = [judged(`echo ${words}`, false), judged(`echo ${words}`, true)]
      if (!inside.ok || !outside.ok) throw new Error('both are asked about')
      expect([inside.box, outside.box]).toEqual(['stays', 'leaves'])
      expect(inside.digest).not.toBe(outside.digest)
      expect(inside.grantKey).not.toBe(outside.grantKey)
      expect(judged(`echo ${words}`, false)).toEqual(inside)
    }),
  )
})

test('a yes to downloading counts for another command only where no check asked about either (AB-11)', () => {
  const download = (command: string, why: AskReason) => {
    const question = box.read({ tool: 'Bash', toolUseId: 't1', input: { command }, why })
    const card = judgeWithBox(box, question, at)
    if (!card.ok) throw new Error(card.message)
    expect(card.box).toBe('downloads')
    return { ...withReason(card, question.why), digest: card.digest }
  }
  const plain = { kind: 'other', words: null }
  const names = fc.uniqueArray(fc.stringMatching(/^[a-z]{1,8}$/), { minLength: 2, maxLength: 2 })
  const kinds = fc.constantFrom('hook', 'rule', 'mode', 'safetyCheck', 'unknown')
  fc.assert(
    fc.property(names, kinds, ([one, two], kind) => {
      const [first, second] = [`npm install ${one}`, `npm install ${two}`]
      const check = { kind, words: 'Look at the name.' }
      const ordinary = download(first, plain)
      expect(download(second, plain).digest).toBe(ordinary.digest)
      expect(ordinary).toMatchObject({
        grant: expect.any(String),
        reason: expect.stringContaining('For this job'),
      })
      const looked = download(first, check)
      const all = [ordinary.digest, looked.digest, download(second, check).digest]
      expect(new Set(all).size).toBe(3)
      expect(download(first, check).digest).toBe(looked.digest)
      expect(looked.grant).toBeNull()
      expect(looked.reason).toContain('It says: Look at the name.')
      expect(looked.reason).not.toContain('For this job')
    }),
  )
})
