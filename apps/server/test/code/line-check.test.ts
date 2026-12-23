import { readFileSync } from 'node:fs'
import { CodeCommandRequestSchema } from '@score/contract'
import { expect, test } from 'vitest'
import { checkLine, NEVER_RUN } from '../../src/code/line-check.ts'
import { checkCommand } from '../../src/domain/engine/command-check/check.ts'
import { decide } from '../../src/runtimes/score/tools/gate-rules.ts'

// RT.U4-3: what becomes of a line, beside what the same check says to an agent.

test('every example of the command check gets the same verdict here, and a blocked one the sentence an agent gets', () => {
  const { answers } = JSON.parse(
    readFileSync(new URL('../fixtures/command-check/hermes-answers.json', import.meta.url), 'utf8'),
  ) as { answers: { command: string }[] }
  const seen = { run: 0, ask: 0, refuse: 0 }
  for (const { command } of answers) {
    const check = checkCommand(command)
    const verdict = checkLine(command)
    seen[verdict.do] += 1
    if (check.kind === 'blocked') {
      expect({ command, verdict }).toEqual({ command, verdict: { do: 'refuse', note: NEVER_RUN } })
      const agent = decide(
        { tool: 'shell', command, timeoutMs: 1000 },
        { sandbox: 'docker', network: false, folder: '/work' },
        {
          ...{ mode: 'off', never: [], goAhead: new Set(), command: check, grants: new Set() },
          ...{ mcp: null, own: null, shown: { ok: true, text: command } },
        },
      )
      expect(agent).toEqual({ do: 'block', text: NEVER_RUN })
    } else if (verdict.do === 'refuse') {
      // The one difference: this terminal has no network.
      expect(check.parts.some((part) => /^git\s+(?:push|pull|fetch)\b/.test(part))).toBe(true)
    } else {
      const same = check.kind === 'clear' ? 'run' : 'ask'
      expect({ command, do: verdict.do }).toEqual({ command, do: same })
    }
    if (verdict.do === 'ask' && check.kind === 'match')
      for (const key of check.keys)
        if (key !== 'too complex to check') expect(verdict.reasons.join()).toContain(key)
  }
  expect(Math.min(...Object.values(seen))).toBeGreaterThan(10)
})

test.each([
  ['git push', 'Push'],
  ['git -C app push --force origin main', 'Push'],
  ['ls && git  push', 'Push'],
  ["bash -c 'git push'", 'Push'],
  ['sudo /usr/bin/git push', 'Push'],
  ['git pull', 'Pull'],
  ['git fetch --all', 'Pull'],
  ['echo "$(git fetch)"', 'Pull'],
])('%s has no network here', (line, button) => {
  const note = `Use ${button} above: this terminal has no network.`
  expect(checkLine(line)).toEqual({ do: 'refuse', note })
})

test.each(['git status', 'git stash push', 'echo git push', 'git log --grep push', 'git pushy'])(
  '%s runs',
  (line) => expect(checkLine(line)).toEqual({ do: 'run' }),
)

test('a check that names nothing asks, and so does one that stopped', () => {
  expect(checkLine('x', { kind: 'match', keys: [], parts: [] }).do).toBe('ask')
  expect(checkLine("echo 'open")).toEqual({
    do: 'ask',
    reasons: [
      'Score can’t tell what all of this line does.',
      'Score could read only a part of it.',
    ],
  })
})

test('one line: the contract refuses a second one', () => {
  expect(CodeCommandRequestSchema.safeParse({ line: 'ls\nrm -rf build' }).success).toBe(false)
})
