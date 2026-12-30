import fc from 'fast-check'
import { copyFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { takeEnvironmentKeys } from '../../src/auth/provider-keys.ts'
import { buildScoreParts } from '../../src/start-server-score.ts'
import type { Mode } from './docker-made-up.ts'
import { INSTALLATION } from './docker-made-up.ts'
import { AT, closeAll, copyOf, engineSuite, rows, runRow, turnFor } from './engine-helpers.ts'
import { openRun } from './gate-helpers.ts'
import { databaseFiles, say, settled, start, stop, until } from './join-helpers.ts'
import { addWorker, cards, said, toolRows } from './tools-join-helpers.ts'
import { madeUpLive } from './tools-live-helpers.ts'

// The start of a server that an earlier one left in the middle of a turn with tools (RT-runtime.md 3.5, R3-15b): first the
// sandboxes, then the runs, and only then anything new.

engineSuite()
beforeEach(() => {
  vi.stubEnv('DOCKER_HOST', undefined)
  vi.stubEnv('XDG_RUNTIME_DIR', undefined)
})
afterEach(() => vi.unstubAllEnvs())

test('wherever a turn with tools is cut off, nothing runs twice, no card stays open and what is unknown is called that', async () => {
  let current = await start()
  const { chat } = await addWorker(current)
  const seen = new Set<string>()
  await fc.assert(
    fc.asyncProperty(
      fc.integer({ min: 0, max: 250 }),
      fc.boolean(),
      fc.constantFrom('[fake:tool]', '[fake:dangerous]'),
      async (after, crash, word) => {
        const { home, server } = current
        const { message } = await current.api<{ message: { id: string } }>(
          'POST',
          `/api/rooms/${chat.roomId}/messages`,
          { text: `Go on ${word}`, jobId: chat.id },
        )
        await wait(after)
        const saved = join(home, '..', 'crashed.db')
        if (crash) {
          rmSync(saved, { force: true })
          server.db.sqlite.prepare('VACUUM INTO ?').run(saved)
        }
        const runOf = (db: typeof server.db) =>
          rows(db, 'SELECT run_id FROM message_runs WHERE parent_message_id = ?', message.id)[0]?.[
            'run_id'
          ] as string | null
        await stop(current)
        if (crash) {
          for (const path of databaseFiles(home)) rmSync(path)
          copyFileSync(saved, join(home, 'score.db'))
        }

        current = await start(home)
        const { db } = current.server
        const run = await until(() => runOf(db))
        const row = await (async () => {
          // A turn that had no run yet begins now, and may ask.
          if (runRow(db, run)['status'] !== 'interrupted' && word === '[fake:dangerous]') {
            const card = await until(
              () => cards(current, run)[0] ?? (runRow(db, run)['ended_at'] ? {} : null),
            )
            if (card['status'] === 'pending')
              await current.api('POST', `/api/approvals/${String(card['id'])}/decision`, {
                choice: 'deny',
              })
          }
          return settled(current, run)
        })()
        const tools = toolRows(current, run)
        expect(tools.length).toBeLessThanOrEqual(1)
        expect(tools.filter((tool) => tool['state'] === 'started')).toEqual([])
        // Fake mode has other cards and calls of its own, of Hermes' agents.
        expect(cards(current, run).filter((card) => card['status'] === 'pending')).toEqual([])
        expect(
          rows(db, "SELECT 1 FROM tool_calls WHERE status = 'running' AND run_id = ?", run),
        ).toEqual([])
        expect(
          rows(db, 'SELECT 1 FROM runs WHERE score_turn_id = ?', String(row['score_turn_id'])),
        ).toHaveLength(1)
        seen.add(`${word} ${String(row['status'])}`)
      },
    ),
    {
      numRuns: 10,
      endOnFailure: true,
      examples: [
        [200, true, '[fake:dangerous]'],
        [200, false, '[fake:dangerous]'],
        [30, true, '[fake:tool]'],
      ],
    },
  )
  expect([...seen]).toContain('[fake:dangerous] interrupted')
  const run = await say(current, chat, 'Still there? [fake:tool]')
  await settled(current, run)
  expect(said(current, run)).toContain('The command ran:')
}, 120_000)

const AGENTS = ['builder', 'lead', 'reviewer', 'designer'] as const

test('R3-15b: no turn is admitted for an agent before its sandboxes are gone, and a Docker that hangs holds only those', async () => {
  const seen = new Set<string>()
  await fc.assert(
    fc.asyncProperty(
      fc.subarray([...AGENTS]),
      fc.constantFrom<Mode>('ok', 'error', 'hang'),
      async (left, mode) => {
        const made = copyOf()
        const { db } = made
        const live = madeUpLive(made)
        const { docker, clock } = live
        for (const agentId of left) {
          const runId = `run-${agentId}`
          openRun(db, runId, agentId)
          const args = ['create', `--label=score.installation=${INSTALLATION}`]
          let containerId = ''
          await clock.until(
            new Promise<void>((resolve) => {
              const child = docker.start('/usr/bin/docker', args, { env: {} })
              child.onOutput((_, chunk) => (containerId = chunk.toString().trim()))
              void child.ended.then(() => resolve())
            }),
          )
          db.sqlite
            .prepare(
              `INSERT INTO score_sandboxes (id, run_id, agent_id, kind, container_id, created_at)
               VALUES (?, ?, ?, 'docker', ?, ?)`,
            )
            .run(`box-${agentId}`, runId, agentId, containerId, AT)
          db.sqlite
            .prepare(
              `INSERT INTO score_tool_runs (request_id, run_id, step, call, tool, digest, allowed_by, state, started_at)
               VALUES (?, ?, 1, 1, 'shell', ?, 'table', 'started', ?)`,
            )
            .run(`${runId}:1:1`, runId, 'a'.repeat(64), AT)
        }
        docker.mode = () => mode
        const open = () => rows(db, "SELECT 1 FROM runs WHERE status = 'running'").length
        // What was open when Docker was asked, for each question.
        const asked: { verb: string; open: number }[] = []
        const { startDocker } = live.programs
        live.programs.startDocker = (file, args, options) => {
          asked.push({ verb: args[0]!, open: open() })
          return startDocker(file, args, options)
        }
        const { engine } = buildScoreParts({
          ...live.parts,
          environment: takeEnvironmentKeys({}),
        })
        const began = clock.time
        // With nothing left behind the start waits for nobody: this clock stands still.
        await (left.length ? clock.until(engine.recover()) : engine.recover())
        expect(clock.time - began).toBeLessThanOrEqual(11_000)
        expect(open()).toBe(0)
        expect(rows(db, "SELECT 1 FROM score_tool_runs WHERE state != 'unknown'")).toEqual([])
        if (left.length) expect(asked[0]).toEqual({ verb: 'ps', open: left.length })
        if (mode === 'ok')
          expect(asked.filter(({ verb }) => verb === 'rm').every((one) => one.open > 0)).toBe(true)
        for (const agentId of AGENTS) {
          const held = mode !== 'ok' && left.includes(agentId)
          expect([agentId, engine.hasPlace(agentId)]).toEqual([agentId, !held])
          if (held)
            await expect(engine.startRun(turnFor(db, agentId))).rejects.toMatchObject({
              status: 429,
            })
        }
        expect(docker.started).toEqual([])
        // Docker comes back: they are ended, and the agents work again.
        docker.mode = () => 'ok'
        for (let n = 0; n < 40 && AGENTS.some((id) => !engine.hasPlace(id)); n += 1)
          await clock.pass(10_000)
        expect(AGENTS.filter((id) => !engine.hasPlace(id))).toEqual([])
        await clock.until(engine.close())
        seen.add(`${mode} ${left.length > 0}`)
        await closeAll()
      },
    ),
    {
      numRuns: 12,
      examples: [
        [['builder', 'lead'], 'ok'],
        [['builder'], 'hang'],
        [['builder'], 'error'],
        [[], 'hang'],
      ],
    },
  )
  expect(seen.size).toBeGreaterThanOrEqual(4)
}, 120_000)

test('a home that nobody can name runs and removes nothing', async () => {
  const made = copyOf()
  const live = madeUpLive(made)
  const { engine, tools } = buildScoreParts({
    ...{ ...live.parts, installationId: null },
    environment: takeEnvironmentKeys({}),
  })
  await engine.recover()
  expect(await tools.sandboxes.status()).toEqual({
    docker: { ready: false, reason: expect.stringContaining('which installation') },
    local: { ready: false, reason: expect.stringContaining('which installation'), note: null },
    desk: { ready: false, reason: expect.stringContaining('screen with a browser') },
    desktop: { ready: false, reason: expect.stringContaining('Linux desktop') },
  })
  expect([live.docker.calls, live.computer.commands]).toEqual([[], []])
  await engine.close()
})
