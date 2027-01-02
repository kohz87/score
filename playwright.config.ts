import { mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { defineConfig, devices } from '@playwright/test'
import { trapRealPrograms } from './apps/server/test/helpers/no-real-programs.ts'

// Tests and the e2e server read times as UTC whatever zone the machine is set to (the VM moved to GMT+8 on 2026-10-28,
// and times rendered in the local zone broke tests written against UTC). Workers and the web server inherit it.
process.env.TZ = 'UTC'

const webPort = process.env.SCORE_WEB_PORT ?? '5173'
const baseURL = `http://127.0.0.1:${webPort}`
// Kanban attempts (5.17a-1) are behind SCORE_KANBAN_ATTEMPTS, so their spec gets its own server with the flag on and
// seeded attempts; every other spec keeps the flag off, exactly as the app ships.
const attemptsPort = String(Number(webPort) + 1)
const attemptsURL = `http://127.0.0.1:${attemptsPort}`
const attemptsSpec = /attempts\.spec\.ts$/
// It also has the one agent that fake mode can still have on the made-up Hermes, `keeper`: the specs of pages that only such
// an agent has run there, and single tests with the tag `@hermes` (RT.R7-8, until RT.R7-12).
const hermesTag = /@hermes/
const hermesSpec =
  /e2e\/(?:advanced-config|agent-(?:channels-history|files|tabs)|bold-(?:add-agent|bot-screen|connections-(?:look-journey|remove)|hermes-updates|local-keys|model-per-chat|screens?|take-over|team|workspaces)|look-plugins|model-(?:picker|settings)|profile-import|profiles|routines|settings|sign-in|team|upload-progress|v2-move-from-hermes)\.spec\.ts$/
// The spec of Score's own agents makes a provider and an agent, so it has a server of its own too: no count, list or
// screenshot of another spec changes.
const scoreAgentPort = String(Number(webPort) + 2)
const scoreAgentURL = `http://127.0.0.1:${scoreAgentPort}`
const scoreAgentSpec =
  /(?:score-(?:agent|context|pictures|goal|goal-git|goal-room|goal-work|coding-screen|desktop|running|work-status|sub-agent-steps|now-step|connectors|programs|talk|calls|pages|drawn|drawn-walls|code|undo|made-files|screen|tools|team|card|settings|memory-skills|memory-folder|helpers|tasks|repeating|claude-code|claude-code-asks|claude-code-box|claude-code-long|web-search|telegram|devices|tasks-drag|tasks-start)|v2-boards|v2-boards-images|v2-boards-bar|v2-apps-use)\.spec\.ts$/
// The screens that make endpoints, keys and a Score agent: the same, and it sets a security password.
const providersPort = String(Number(webPort) + 3)
const providersURL = `http://127.0.0.1:${providersPort}`
const providersSpec = /v2-providers\.spec\.ts$/
// Code with the samples of fake mode (RT.U4-9): the made-up project, its Git and its remote are in no other spec's way.
const samplesPort = String(Number(webPort) + 4)
const samplesURL = `http://127.0.0.1:${samplesPort}`
const samplesSpec = /v2-code-asks\.spec\.ts$/
// It writes into the same made-up project, so it comes after (RT.U4-13).
const codeAgentSpec = /v2-code-agent\.spec\.ts$/
// It chooses a main agent, and then every bare address opens Home (RT.U5-1): last on that server.
const homeSpec = /v2-home\.spec\.ts$/
// The morning brief there; it puts the tasks of that server away (RT.U5-1, step C).
const briefSpec = /v2-home-brief\.spec\.ts$/
// E2E never touches the developer's real Score home (~/.score): each run gets a throwaway one. Everything a run creates
// (server homes, logs, and the temp folders specs and servers make) lives under one folder in /tmp that globalTeardown
// removes, so a run leaves nothing behind. The name is fixed per web port because Playwright evaluates this config in
// several processes; the first server command clears the previous run's state if a crash left it behind.
const runDir = process.env.SCORE_E2E_HOME ?? join(tmpdir(), `score-e2e-${webPort}`)
const scoreHome = join(runDir, 'home')
const attemptsHome = join(runDir, 'attempts-home')
const scoreAgentHome = join(runDir, 'score-agent-home')
const providersHome = join(runDir, 'v2-providers-home')
const samplesHome = join(runDir, 'samples-home')
const scratch = join(runDir, 'tmp')
for (const dir of [runDir, scratch]) mkdirSync(dir, { recursive: true })

// The coding-agent CLIs are replaced by a script that prints hand-made fixtures (PLAN 7.2); no model is ever called.
const fakeCodingCli = resolve('apps/server/test/fixtures/coding/fake-cli.mjs')

// Workers inherit this, so specs that need a paired browser can read the pairing link the server logs.
process.env.SCORE_E2E_HOME = runDir
process.env.TMPDIR = scratch
// So do the web servers: neither finds the real claude or codex. e2e/global-teardown.ts fails a run that tried.
trapRealPrograms(join(runDir, 'no-real-programs'))

const oldHermes = {
  ...devices['Desktop Chrome'],
  baseURL: attemptsURL,
  storageState: join(runDir, 'attempts-paired-state.json'),
}

export default defineConfig({
  testDir: './e2e',
  globalSetup: './e2e/global-setup.ts',
  globalTeardown: './e2e/global-teardown.ts',
  fullyParallel: true,
  // Several builders share one machine: each e2e run takes a bounded share (SCORE_E2E_WORKERS overrides).
  workers: Number(process.env['SCORE_E2E_WORKERS'] ?? 4),
  forbidOnly: !!process.env.CI,
  reporter: [['list']],
  use: { baseURL, trace: 'on-first-retry', timezoneId: 'UTC' },
  projects: [
    // First, and in this order: a pairing link lives 15 minutes and a whole run takes longer, so the servers with a few
    // specs each are paired at the start of the run, not after everything else (v2 e2e run, 2026-12-22). The two smallest go
    // first: behind Score's own agents, whose specs alone take that long by now, their links were over (2026-12-31).
    ...(process.env.SCORE_E2E_DEV
      ? []
      : [
          {
            name: 'v2-providers',
            testMatch: providersSpec,
            use: { ...devices['Desktop Chrome'], baseURL: providersURL },
          },
          {
            name: 'v2-code-samples',
            testMatch: samplesSpec,
            use: { ...devices['Desktop Chrome'], baseURL: samplesURL },
          },
          {
            name: 'attempts',
            testMatch: attemptsSpec,
            use: { ...devices['Desktop Chrome'], baseURL: attemptsURL },
          },
          { name: 'old-hermes', testMatch: hermesSpec, use: oldHermes },
          // The single tests of other specs, by their tag.
          { name: 'old-hermes-tagged', grep: hermesTag, use: oldHermes },
          {
            name: 'score-agent',
            testMatch: scoreAgentSpec,
            use: { ...devices['Desktop Chrome'], baseURL: scoreAgentURL },
          },
          {
            name: 'v2-code-agent',
            testMatch: codeAgentSpec,
            dependencies: ['v2-code-samples'],
            use: { ...devices['Desktop Chrome'], baseURL: samplesURL },
          },
          {
            name: 'v2-home',
            testMatch: homeSpec,
            dependencies: ['v2-code-agent'],
            use: { ...devices['Desktop Chrome'], baseURL: samplesURL },
          },
          {
            name: 'v2-home-brief',
            testMatch: briefSpec,
            dependencies: ['v2-home'],
            use: { ...devices['Desktop Chrome'], baseURL: samplesURL },
          },
        ]),
    // A project's testIgnore replaces the top-level one, so the README screenshot generator (its own config,
    // `pnpm screenshots`) is excluded here.
    {
      name: 'chromium',
      grepInvert: hermesTag,
      testIgnore: [
        attemptsSpec,
        hermesSpec,
        scoreAgentSpec,
        providersSpec,
        samplesSpec,
        codeAgentSpec,
        homeSpec,
        briefSpec,
        /e2e\/readme\//,
      ],
      // Paired, as a person's browser is: an unpaired one gets no live events (RT.U1-30; e2e/global-setup.ts).
      use: { ...devices['Desktop Chrome'], storageState: join(runDir, 'paired-state.json') },
    },
  ],
  // E2E runs the production build (what the owner runs): one Score process serving the built web app on the web port.
  // The unbundled dev server loads ~130 modules per page, and on full page loads headless Chromium dropped some with
  // ERR_INSUFFICIENT_RESOURCES (2026-10-08), so the page never started. SCORE_E2E_DEV=1 keeps the Vite dev server.
  webServer: process.env.SCORE_E2E_DEV
    ? [
        {
          command: `rm -rf ${scoreHome} ${join(runDir, 'paired.lock')} ${join(runDir, 'paired-session.json')}; pnpm dev 2>&1 | tee ${join(runDir, 'dev.log')}`,
          // The server only accepts mutations from its own web origin, so it must follow SCORE_WEB_PORT.
          env: {
            SCORE_HOME: scoreHome,
            TMPDIR: scratch,
            SCORE_MODE: 'fake',
            SCORE_CODING_FAKE_CLI: fakeCodingCli,
            // The fake Codex writes its session log (with a rate_limits line) here, never the real ~/.codex.
            CODEX_HOME: join(runDir, 'codex-home'),
            SCORE_FAKE_REWIND_SKIP: 'reviewer:compressed',
            SCORE_WEB_ORIGIN: baseURL,
            // The specs read the pairing link from dev.log: a non-terminal stdout only gets it on request.
            SCORE_PRINT_PAIR_LINK: '1',
          },
          url: baseURL,
          reuseExistingServer: !process.env.CI,
          timeout: 60_000,
        },
      ]
    : [
        {
          command: `rm -rf ${scoreHome} ${join(runDir, 'paired.lock')} ${join(runDir, 'paired-session.json')}; pnpm build >/dev/null && node scripts/start.mjs 2>&1 | tee ${join(runDir, 'dev.log')}`,
          env: {
            SCORE_HOME: scoreHome,
            TMPDIR: scratch,
            SCORE_MODE: 'fake',
            SCORE_CODING_FAKE_CLI: fakeCodingCli,
            // The fake Codex writes its session log (with a rate_limits line) here, never the real ~/.codex.
            CODEX_HOME: join(runDir, 'codex-home'),
            // The fake adapter cannot rewind this agent (PLAN 5.33: "Hide in Score only").
            SCORE_FAKE_REWIND_SKIP: 'reviewer:compressed',
            SCORE_SERVE_WEB: '1',
            SCORE_PORT: webPort,
            SCORE_WEB_ORIGIN: baseURL,
            SCORE_PRINT_PAIR_LINK: '1',
          },
          url: baseURL,
          reuseExistingServer: !process.env.CI,
          timeout: 300_000,
        },
        {
          // Build once (the first server builds); this one only serves.
          command: `rm -rf ${attemptsHome} ${join(runDir, 'attempts-paired.lock')} ${join(runDir, 'attempts-paired-session.json')} ${join(runDir, 'attempts-codex-home')}; node scripts/start.mjs 2>&1 | tee ${join(runDir, 'attempts.log')}`,
          env: {
            SCORE_HOME: attemptsHome,
            TMPDIR: scratch,
            SCORE_MODE: 'fake',
            SCORE_KANBAN_ATTEMPTS: '1',
            SCORE_E2E_SEED_ATTEMPTS: '1',
            SCORE_FAKE_HERMES: '1',
            SCORE_CODING_FAKE_CLI: fakeCodingCli,
            CODEX_HOME: join(runDir, 'attempts-codex-home'),
            // This agent can't be rewound (PLAN 5.33: "Hide in Score only").
            SCORE_FAKE_REWIND_SKIP: 'keeper:compressed',
            SCORE_SERVE_WEB: '1',
            SCORE_PORT: attemptsPort,
            SCORE_WEB_ORIGIN: attemptsURL,
            SCORE_PRINT_PAIR_LINK: '1',
          },
          url: attemptsURL,
          reuseExistingServer: !process.env.CI,
          timeout: 300_000,
        },
        {
          command: `rm -rf ${scoreAgentHome} ${scoreAgentHome}-person ${scoreAgentHome}-run ${join(runDir, 'score-agent-paired.lock')} ${join(runDir, 'score-agent-paired-session.json')}; node e2e/score-agent-server.mjs 2>&1 | tee ${join(runDir, 'score-agent.log')}`,
          env: {
            SCORE_HOME: scoreAgentHome,
            TMPDIR: scratch,
            SCORE_MODE: 'fake',
            SCORE_CODING_FAKE_CLI: fakeCodingCli,
            CODEX_HOME: join(runDir, 'score-agent-codex-home'),
            // New enough to search the web for Score's own agents (RT.R3-30).
            SCORE_CODING_FAKE_CODEX_VERSION: '0.170.0',
            SCORE_SERVE_WEB: '1',
            SCORE_PORT: scoreAgentPort,
            SCORE_WEB_ORIGIN: scoreAgentURL,
            SCORE_PRINT_PAIR_LINK: '1',
          },
          url: scoreAgentURL,
          reuseExistingServer: !process.env.CI,
          timeout: 300_000,
        },
        {
          command: `rm -rf ${providersHome} ${join(runDir, 'v2-providers-codex-home')}; node scripts/start.mjs 2>&1 | tee ${join(runDir, 'v2-providers.log')}`,
          env: {
            SCORE_HOME: providersHome,
            // One agent on Hermes, which could read a key; Score's own work in a box and can't.
            SCORE_FAKE_HERMES: '1',
            TMPDIR: scratch,
            SCORE_MODE: 'fake',
            SCORE_CODING_FAKE_CLI: fakeCodingCli,
            CODEX_HOME: join(runDir, 'v2-providers-codex-home'),
            SCORE_SERVE_WEB: '1',
            SCORE_PORT: providersPort,
            SCORE_WEB_ORIGIN: providersURL,
            SCORE_PRINT_PAIR_LINK: '1',
          },
          url: providersURL,
          reuseExistingServer: !process.env.CI,
          timeout: 300_000,
        },
        {
          command: `rm -rf ${samplesHome} ${join(runDir, 'samples-paired.lock')} ${join(runDir, 'samples-paired-session.json')} ${join(runDir, 'samples-codex-home')}; node scripts/start.mjs 2>&1 | tee ${join(runDir, 'samples.log')}`,
          env: {
            SCORE_HOME: samplesHome,
            TMPDIR: scratch,
            SCORE_MODE: 'fake',
            SCORE_DEMO_SAMPLES: '1',
            SCORE_CODING_FAKE_CLI: fakeCodingCli,
            CODEX_HOME: join(runDir, 'samples-codex-home'),
            SCORE_SERVE_WEB: '1',
            SCORE_PORT: samplesPort,
            SCORE_WEB_ORIGIN: samplesURL,
            SCORE_PRINT_PAIR_LINK: '1',
          },
          url: samplesURL,
          reuseExistingServer: !process.env.CI,
          timeout: 300_000,
        },
      ],
})
