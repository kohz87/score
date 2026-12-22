import fc from 'fast-check'
import { expect, test } from 'vitest'
import { checkCommand } from '../../src/domain/engine/command-check/check.ts'
import { decide } from '../../src/runtimes/score/tools/gate-rules.ts'
import type { Place } from '../../src/runtimes/score/tools/types.ts'

// The check and the gate together: a Never rule holds in every mode, however the command is written around.

const quote = (text: string): string => `'${text.replaceAll("'", "'\\''")}'`
/** Each runs what it is given, in bash or in a shell that has no `[[` and no `((`. */
const PREFIXES = [
  ...['sudo ', 'sudo -nu root ', 'env A=1 ', 'nice -n 5 ', 'timeout 5 ', 'doas -u root '],
  ...['ls | xargs ', 'xargs -0n 1 ', 'busybox ', 'flock -w 5 a.lock ', 'watch -n 5 '],
  ...['/usr/bin/nohup ', 'command '],
]
const AROUND: ((command: string) => string)[] = [
  (command) => `echo [[; ${command}; echo ]]`,
  (command) => `[[ a || ${command} ]]`,
  (command) => `((${command}))`,
  (command) => `!(${command})`,
  (command) => `( ${command} )`,
  (command) => `echo $( ${command} )`,
  (command) => `cat <( ${command} )`,
  (command) => `if ${command}; then ls; fi`,
  (command) => `sh -c ${quote(command)}`,
  (command) => `watch ${quote(command)}`,
  (command) => `env -iS ${quote(command)}`,
  (command) => `flock a.lock -c ${quote(command)}`,
  // The reading stops here, before it reaches the command.
  (command) => `${'$(echo '.repeat(6)}a${')'.repeat(6)}; ${command}`,
]
const wrapped = fc
  .tuple(
    fc.array(fc.constantFrom(...PREFIXES), { maxLength: 7 }),
    fc.boolean(),
    fc.array(fc.constantFrom(...AROUND), { maxLength: 6 }),
  )
  .map(([prefixes, find, around]) => {
    const command = `${prefixes.join('')}npm publish --tag x`
    const inner = find ? `find . -name a -exec ${command} \\;` : command
    return around.reduce((text, wrap) => wrap(text), inner)
  })

test('a command under a Never rule never runs and never gets a card (R3-3f)', () => {
  const answers = { block: 0, error: 0 }
  fc.assert(
    fc.property(
      wrapped,
      fc.constantFrom('manual' as const, 'smart' as const, 'off' as const),
      fc.constantFrom('docker' as const, 'local' as const),
      (command, mode, sandbox) => {
        const place: Place = { sandbox, network: true, folder: '/work/a' }
        const decision = decide({ tool: 'shell', command, timeoutMs: 1000 }, place, {
          mode,
          never: ['npm publish*'],
          goAhead: new Set(),
          command: checkCommand(command),
          grants: new Set(),
          mcp: null,
          own: null,
          shown: { ok: true, text: command },
        })
        expect({ command, do: decision.do }).toEqual({
          command,
          do: expect.stringMatching(/^(?:block|error)$/) as unknown,
        })
        answers[decision.do as 'block' | 'error'] += 1
      },
    ),
    { numRuns: 2000 },
  )
  // Both answers came up, and mostly the rule itself was found.
  expect(answers.error).toBeGreaterThan(50)
  expect(answers.block).toBeGreaterThan(200)
})
