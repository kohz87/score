import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { createDockerSandbox } from '../../src/runtimes/score/sandbox/docker-run.ts'
import { fileProgram } from '../../src/runtimes/score/tools/file-script.ts'
import type { Sandbox } from '../../src/runtimes/score/tools/sandbox.ts'
import { IMAGE, MadeUpClock, MadeUpDocker, MadeUpRows, serverOn } from './docker-made-up.ts'
import { filesIn, folder } from './files-helpers.ts'

test('the file tools, the program they really send and the Docker sandbox fit together', async () => {
  const root = folder()
  const clock = new MadeUpClock()
  const docker = new MadeUpDocker(clock)
  const started = new Set<string>()
  docker.program = ({ args, stdin }) => {
    started.add(args[args.indexOf('--entrypoint') + 1]!)
    // The container's /workspace is the temporary folder here; all else is as it was sent.
    const end = stdin.indexOf(0x0a)
    const head = JSON.parse(stdin.toString('utf8', 0, end)) as { root: string }
    expect(head.root).toBe('/workspace')
    const input = Buffer.concat([
      Buffer.from(JSON.stringify({ ...head, root })),
      stdin.subarray(end),
    ])
    const program = args.slice(args.indexOf(`${IMAGE.name}@${IMAGE.digest}`) + 1)
    const { status, stdout, stderr } = spawnSync(process.execPath, program, { input, env: {} })
    return {
      ms: 1,
      code: status ?? 1,
      output: [
        ['out', stdout],
        ['err', stderr],
      ],
    }
  }
  const real = createDockerSandbox(serverOn(docker, new MadeUpRows(docker), { fileProgram }).deps)
  const sandbox: Sandbox = { run: (request) => clock.until(real.run(request)) }
  const files = filesIn(root, sandbox)
  expect(await files.write('sub/a.txt', 'one two\n')).toMatchObject({ state: 'ok' })
  expect(await files.edit('sub/a.txt', 'two', 'three')).toMatchObject({ state: 'ok' })
  expect((await files.read('sub/a.txt')).text).toContain('\none three\n')
  expect((await files.search('three')).text).toBe('sub/a.txt:1: one three')
  expect(readFileSync(join(root, 'sub/a.txt'), 'utf8')).toBe('one three\n')
  expect([...started]).toEqual(['/usr/local/bin/node'])
})
