// The server of the specs of Score's own agents (playwright.config.ts): `scripts/start.mjs` in fake mode, with a made-up
// service manager. So the made-up Codex can take a step of a job, which a computer without supervised services refuses.
import { mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const root = new URL('../', import.meta.url)
const server = (path) => import(new URL(`apps/server/${path}`, root).href)
if (process.env.SCORE_MODE !== 'fake') throw new Error('This server is for fake mode only')

// Nothing here may look into the person's own home, not even for a setting of a coding program.
const home = `${process.env.SCORE_HOME}-person`
const runtimeDir = `${process.env.SCORE_HOME}-run`
mkdirSync(home, { recursive: true })
mkdirSync(runtimeDir, { recursive: true, mode: 0o700 })
Object.assign(process.env, { HOME: home, XDG_RUNTIME_DIR: runtimeDir })

const require = createRequire(new URL('apps/server/package.json', root))
const { register } = await import(pathToFileURL(require.resolve('tsx/esm/api')).href)
register()
const [{ loadConfig }, { startServer }, { processStart }, { FakeSystemd }] = await Promise.all([
  server('src/config.ts'),
  server('src/start-server.ts'),
  server('src/runtimes/coding/proc.ts'),
  server('test/helpers/fake-systemd.ts'),
])

const fake = new FakeSystemd()
const running = await startServer(loadConfig(process.env), {
  codingUnits: {
    home,
    run: fake.run,
    population: fake.population,
    proc: {
      start: (pid) => fake.procStart(pid) ?? processStart(pid),
      cgroup: (_pid, claimed) => claimed,
      boot: () => fake.boot,
    },
    manager: () => Promise.resolve({ pid: fake.managerPid, start: '1000' }),
    signalSupervisor: fake.signal,
    notifySocket: join(runtimeDir, 'notify'),
    notifyBin: null,
    specOverrides: { tickMs: 50, pollMs: 20 },
    pollMs: 20,
  },
})
process.stdout.write(
  `Pair this browser: ${process.env.SCORE_WEB_ORIGIN}/pair#${running.pairingToken}\n`,
)
for (const signal of ['SIGINT', 'SIGTERM'])
  process.on(signal, () => {
    void fake
      .cleanup()
      .then(() => running.close())
      .catch((error) => {
        process.stderr.write(`Score server could not close: ${String(error)}\n`)
        process.exitCode = 1
      })
  })
