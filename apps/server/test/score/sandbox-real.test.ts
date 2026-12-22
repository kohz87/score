import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { cleanUp } from '../../src/runtimes/score/sandbox/cleanup.ts'
import { listArgs } from '../../src/runtimes/score/sandbox/docker-args.ts'
import { askDocker, type StartDocker } from '../../src/runtimes/score/sandbox/docker-client.ts'
import { probeDocker } from '../../src/runtimes/score/sandbox/docker-probe.ts'
import { createDockerSandbox } from '../../src/runtimes/score/sandbox/docker-run.ts'
import { createRemover } from '../../src/runtimes/score/sandbox/removal.ts'
import {
  emptyClientFolder,
  findDocker,
  startProcess,
} from '../../src/runtimes/score/sandbox/start-process.ts'
import { fileProgram } from '../../src/runtimes/score/tools/file-script.ts'
import type { SandboxRequest } from '../../src/runtimes/score/tools/sandbox.ts'
import { MadeUpClock, MadeUpDocker, MadeUpRows, serverOn, shell } from './docker-made-up.ts'
import { realClock } from './engine-helpers.ts'
import { filesIn } from './files-helpers.ts'

// The real Docker, for the lead: SCORE_REAL_DOCKER=1. It uses temporary folders and an installation id of its own, needs
// the image on this computer, and pulls nothing.

const asked = process.env.SCORE_REAL_DOCKER === '1'
if (!asked) console.info('sandbox-real.test.ts: not run (SCORE_REAL_DOCKER=1 runs it)')

describe.runIf(asked)(
  'the real Docker',
  () => {
    const rows = new MadeUpRows(new MadeUpDocker(new MadeUpClock()))
    let home: string
    let folder: string
    let emptyFolder: string
    beforeAll(() => {
      home = realpathSync(mkdtempSync(join(tmpdir(), 'score-real-home-')))
      folder = realpathSync(mkdtempSync(join(tmpdir(), 'score-real-work-')))
      emptyFolder = emptyClientFolder(home)
      mkdirSync(join(folder, '.git', 'hooks'), { recursive: true })
    })
    afterAll(async () => {
      await cleanUp(server().deps)
      for (const path of [home, folder]) rmSync(path, { recursive: true, force: true })
    })

    const server = (start: StartDocker = startProcess) =>
      serverOn(new MadeUpDocker(new MadeUpClock()), rows, {
        start,
        find: findDocker,
        emptyFolder,
        dockerHost: process.env.DOCKER_HOST,
        clock: realClock,
        installationId: '7e57'.repeat(4),
        image: () => ({
          name: 'node:24-bookworm',
          digest: 'sha256:94e2ee3f505eff24c7ce2b866a6df9285f9652c42c9beefd1070ec3effc13e1f',
        }),
        user: { uid: process.getuid!(), gid: process.getgid!() },
        fileProgram: () => ({
          program: [
            '/usr/local/bin/node',
            '-e',
            `const hash = require('node:crypto').createHash('sha256')
process.stdin.on('data', (part) => hash.update(part)).on('end', () => console.log(hash.digest('hex')))`,
          ],
          stdin: Buffer.alloc(256 * 1024, 'input '),
        }),
      })
    const command = (text: string, change: Partial<SandboxRequest> = {}) =>
      shell(text, { place: { sandbox: 'docker', network: false, folder }, ...change })
    const run = (text: string, change: Partial<SandboxRequest> = {}) =>
      createDockerSandbox(server().deps).run(command(text, change))
    const said = async (text: string, change: Partial<SandboxRequest> = {}) => {
      const end = await run(text, change)
      if (end.kind !== 'exited') throw new Error(`It ended as ${end.kind}`)
      return { code: end.code, out: end.out.toString(), err: end.err.toString(), cut: end.cut }
    }
    const containers = async () => {
      const answer = await askDocker(server().deps, listArgs('7e57'.repeat(4)), 20_000)
      expect(answer?.code).toBe(0)
      return answer!.out.split('\n').filter(Boolean)
    }

    test('the walls stand', async () => {
      expect(await probeDocker({ ...server().deps, home })).toEqual({ ready: true })
      expect(await containers()).toEqual([])
    })

    test('code, output and input', async () => {
      expect(await said('echo out; echo err >&2; exit 7')).toEqual({
        code: 7,
        out: 'out\n',
        err: 'err\n',
        cut: false,
      })
      expect(await said('head -c 3000000 /dev/zero')).toMatchObject({ code: 0, cut: true })
      const request = { op: 'stat', path: 'a' } as const
      expect((await said('', { program: { kind: 'files', request } })).out.trim()).toBe(
        createHash('sha256')
          .update(Buffer.alloc(256 * 1024, 'input '))
          .digest('hex'),
      )
      // Docker's own words, printed by the program.
      const text = 'Error response from daemon: No such container'
      expect(await said(`echo '${text}' >&2; exit 1`)).toMatchObject({ code: 1, err: `${text}\n` })
    })

    test('files keep their owner, the hooks can’t be written, and a file named sh isn’t run', async () => {
      writeFileSync(join(folder, 'sh'), 'console.log("not the shell")')
      const { out } = await said(
        'echo hi > made; echo x > .git/hooks/pre-commit || echo refused; cat made',
      )
      expect(out).toBe('refused\nhi\n')
      expect(statSync(join(folder, 'made')).uid).toBe(process.getuid!())
    })

    test('the file tools work in the image, with the program Score really sends', async () => {
      const sandbox = createDockerSandbox({ ...server().deps, fileProgram })
      const files = filesIn(folder, sandbox)
      expect(await files.write('sub/a.txt', 'one two\n')).toMatchObject({ state: 'ok' })
      expect(await files.edit('sub/a.txt', 'two', 'three')).toMatchObject({ state: 'ok' })
      expect((await files.read('sub/a.txt')).text).toContain('\none three\n')
      expect((await files.search('three')).text).toBe('sub/a.txt:1: one three')
    })

    test('the network is there only when it was asked for', async () => {
      const place = { sandbox: 'docker' as const, folder }
      const names = 'tail -n +3 /proc/net/dev | cut -d: -f1 | tr -d " "'
      expect((await said(names, { place: { ...place, network: false } })).out).toBe('lo\n')
      expect((await said(names, { place: { ...place, network: true } })).out).toContain('eth0')
    })

    test('the time limit and Stop kill it, background programs too', async () => {
      const late = await run('sleep 600 & echo begun; sleep 600', { timeoutMs: 3000 })
      expect(late.kind).toBe('timeout')
      expect('out' in late && late.out.toString()).toBe('begun\n')
      expect(await containers()).toEqual([])
      const sandbox = createDockerSandbox(server().deps)
      const running = sandbox.run(command('sleep 600'))
      await expect.poll(containers).toHaveLength(1)
      expect(await sandbox.stop('run')).toBe('stopped')
      expect((await running).kind).toBe('stopped')
      expect(await containers()).toEqual([])
    })

    test('a program that isn’t in the image never started; a container that isn’t there is gone', async () => {
      const { deps } = server()
      const sandbox = createDockerSandbox({
        ...deps,
        fileProgram: () => ({ program: ['/nowhere/program'], stdin: Buffer.alloc(0) }),
      })
      const request = { op: 'stat', path: 'a' } as const
      const end = await sandbox.run(command('', { program: { kind: 'files', request } }))
      expect(end).toEqual({ kind: 'unavailable' })
      const unknown = { id: null, runId: null, containerId: 'c'.repeat(64) }
      expect(await createRemover(deps, () => undefined).remove(unknown)).toBe(true)
    })

    test('the next start of the server ends what a dead one left', async () => {
      let dead = false
      const first = server((...call) => {
        if (dead) throw new Error('This server is dead')
        return startProcess(...call)
      })
      const sandbox = createDockerSandbox(first.deps)
      const running = sandbox.run(command('sleep 600', { timeoutMs: 3000 }))
      await expect.poll(containers).toHaveLength(1)
      await expect.poll(rows.open).toHaveLength(1)
      dead = true
      await running
      expect(await containers()).toHaveLength(1)
      const { blocked, listed } = await cleanUp(server().deps)
      expect([[...blocked], listed()]).toEqual([[], true])
      expect(await containers()).toEqual([])
      sandbox.close()
    })

    test('the time per command', async () => {
      const times: number[] = []
      for (let n = 0; n < 10; n += 1) {
        const start = performance.now()
        await said('true')
        times.push(performance.now() - start)
      }
      times.sort((a, b) => a - b)
      console.info(
        `one command: middle ${Math.round(times[5]!)} ms, longest ${Math.round(times[9]!)} ms`,
      )
    })
  },
  120_000,
)
