import * as fc from 'fast-check'
import { expect, test } from 'vitest'
import { judgeWithBox } from '../../src/runtimes/coding/agent-box/judge.ts'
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
  door: { canOpen: false, isOpen: () => false, open: () => Promise.resolve() },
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
