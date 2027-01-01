import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createSecureContext, type SecureContextOptions, type TlsOptions } from 'node:tls'
import type { FastifyInstance } from 'fastify'
import { buildApp, buildBridgeApp } from './app.ts'
import { takeEnvironmentKeys } from './auth/provider-keys.ts'
import { SqliteSessionStore } from './auth/sqlite-session-store.ts'
import { resolveJournalDir, type Config } from './config.ts'
import { getEpoch } from './db/index.ts'
import { ApprovalOutbox } from './domain/approval-outbox.ts'
import { createBoards } from './domain/boards/boards.ts'
import { CodingJournal } from './domain/orchestration/coding-journal.ts'
import { Orchestrator } from './domain/orchestration/executor.ts'
import { GlobalFenceStore } from './domain/orchestration/fence.ts'
import { ExecutionJournal, journalScope } from './domain/orchestration/journal.ts'
import { listenDual } from './dual-listener.ts'
import {
  createHermesCopySource,
  createScreenshotImporter,
  hermesPlaces,
  loadBridgeBootstrap,
  RewindBroker,
} from './hermes/index.ts'
import { buildGuideApp } from './http/https-guide.ts'
import { loadWebAssets, type WebAssets } from './http/web-assets.ts'
import { KnowledgeAgentApi } from './knowledge/agent-api.ts'
import { McpAccessStore } from './mcp/access.ts'
import { MediaStore } from './media/store.ts'
import { removePastAgents } from './runtimes/coding/removal.ts'
import { CodingRuntime } from './runtimes/coding/service.ts'
import { locatorForMode } from './runtimes/coding/cli.ts'
import { fallbackForced, fenceBarrier, UnitBackend } from './runtimes/coding/unit-backend.ts'
import { makeCheckSpawner } from './runtimes/check/spawn-check.ts'
import { enginePort } from './engines/registry.ts'
import { buildServerApps } from './start-server-apps.ts'
import { startBackgroundServices, startHoldRecovery } from './start-server-background.ts'
import { codeOf } from './start-server-code.ts'
import { backendLine, buildAgentBoxes, joinCodingMemory } from './start-server-coding.ts'
import { buildDesks } from './start-server-desks.ts'
import { startKnowledge } from './start-server-knowledge.ts'
import { ServerLifecycle } from './start-server-lifecycle.ts'
import { buildNetworkDoor } from './start-server-network-door.ts'
import { INSECURE_FLAG_REMOVED, type StartServerOptions } from './start-server-options.ts'
import { createServerPort, fakeJobs, fakeModeOf, joinFakeHermes } from './start-server-fake.ts'
import { buildScoreParts, realClock } from './start-server-score.ts'
import { startTeam } from './start-server-team.ts'
import { buildWorkScreens } from './start-server-work-screens.ts'
import { buildScoreWork } from './start-server-work.ts'
import { initializeScoreState, realHome } from './start-server-state.ts'
import { namedCertificates } from './tls-names.ts'
import { rootPolicyFor } from './workspace/root-policy.ts'
import { homedir, tmpdir } from 'node:os'

export { startGuideServer } from './start-server-guide.ts'

/** Stands in for the installation id while it is unresolved: the backend is disabled and launches nothing. */
const UNRESOLVED_INSTALLATION = '00000000-0000-4000-8000-000000000000'

export async function startServer(
  config: Config,
  {
    logger,
    listen,
    listenBridge,
    webDirectory,
    codingUnits,
    hermesCopy,
    madeUp,
    networkDoor: doorParts,
  }: StartServerOptions = {},
) {
  // First of all: no process started from here on may inherit a key (docs/invariants/v2-runtime.md R2-12b).
  const environment = takeEnvironmentKeys(process.env)
  let https: (SecureContextOptions & Pick<TlsOptions, 'SNICallback'>) | undefined
  let webAssets: WebAssets | undefined
  // Validate transport and the build before opening Score state or starting the adapter.
  if (config.remote) {
    if (config.remote.tlsCert && config.remote.tlsKey) {
      https = { cert: readFileSync(config.remote.tlsCert), key: readFileSync(config.remote.tlsKey) }
      createSecureContext(https)
      if (config.remote.tlsNamesDir)
        https.SNICallback = namedCertificates(config.remote.tlsNamesDir).sniCallback
    }
  }
  if (config.remote || config.serveWeb)
    webAssets = loadWebAssets(
      webDirectory ?? fileURLToPath(new URL('../../web/dist/', import.meta.url)),
    )
  let app: FastifyInstance | undefined
  let bridgeApp: FastifyInstance | undefined
  const lifecycle = new ServerLifecycle()
  const close = () => lifecycle.close()
  try {
    const { rootProvenance, installation, installationBlock, database, ingest } =
      initializeScoreState(
        config,
        (homeLock) => {
          lifecycle.homeLock = homeLock
        },
        (opened) => {
          lifecycle.db = opened
        },
      )
    lifecycle.ingest = ingest
    const media = new MediaStore(database, join(config.home, 'media'), {
      ...(config.mediaQuotaMb ? { quotaBytes: config.mediaQuotaMb * 1024 * 1024 } : {}),
    })
    // Session rewinds (5.33): the live port asks, the bridge routes hand the command to the plugin.
    const rewindBroker = new RewindBroker()
    // The fence store exists a few lines further down; the port only asks once it is started.
    let holding: () => string | null = () => null
    const port = createServerPort(config, {
      frozen: () => holding(),
      db: database,
      rewindBroker,
      imageReader: (id) => media.read(id),
      onError: (error) => app?.log.error({ err: error }, 'Hermes observation failed'),
    })
    lifecycle.port = port
    if (config.mode === 'live') process.stderr.write(`${hermesPlaces(config)}\n`)
    const adapter = port
    // Orchestrations (PLAN 7.5a): the execution journal lives outside the home; every start compares it with the
    // database and fences admission when they disagree (design v3).
    // Per-installation namespace (7.7a §2); while the installation is unresolved the legacy path is only read (its
    // writers are refused after a cutover) and the hard block keeps the fence up.
    const journal =
      installation?.ok && installationBlock === null
        ? new ExecutionJournal(installation.namespaceDir, installation.id)
        : new ExecutionJournal(resolveJournalDir(config), journalScope(realHome(config.home)))
    const fenceStore = new GlobalFenceStore(database, journal)
    fenceStore.setHardBlock(installationBlock)
    fenceStore.setCopiedFrom(installation?.ok ? installation.copiedFrom : undefined)
    holding = () => fenceStore.frozenNotice()
    const fenced = fenceStore.startupCheck()
    if (rootProvenance && rootProvenance.state !== 'known') {
      const why =
        rootProvenance.state === 'corrupt'
          ? `The journal-root record outside the home is unreadable (${rootProvenance.reason})`
          : rootProvenance.state === 'missing'
            ? 'No journal-root record exists outside the home'
            : "The journal-root record outside the home doesn't list this home"
      if (
        fenceStore.fenceUnverifiedRoot(why) &&
        !fenced.reasons.includes('journal_root_unverified')
      )
        fenced.reasons.push('journal_root_unverified')
    }
    if (fenced.reasons.length > 0)
      process.stderr.write(
        `Orchestration admission is fenced (${fenced.reasons.join(', ')}): review the reconciliation list in Score before lifting it.\n`,
      )
    // Coding agents (PLAN 7.2): fake mode never starts a real CLI (see locatorForMode).
    // Coding backend (7.7a). Live mode always gets a UnitBackend: it owns the admission barriers (fences, orphan units,
    // held launches) and the reconciliation of both inventories, whichever backend launches. Whether runs are
    // *supervised* is decided by the capability check; a forced fallback, a missing runtime directory or an unresolved
    // installation only mark the backend disabled (review #5).
    const runtimeDir = process.env.XDG_RUNTIME_DIR
    const forcedFallback = fallbackForced(process.env)
    const disabled =
      installation?.ok !== true || installationBlock !== null
        ? (installationBlock ?? 'This installation isn’t resolved yet.')
        : !runtimeDir
          ? 'There is no user runtime folder ($XDG_RUNTIME_DIR).'
          : forcedFallback
            ? 'The fallback is forced (SCORE_CODING_BACKEND).'
            : undefined
    const resolved = installation?.ok === true ? installation : undefined
    const codingJournal = new CodingJournal(journal, () => database.sqlite.isTransaction)
    let orchestrator: Orchestrator | undefined = undefined
    const unit =
      config.mode === 'live' || codingUnits
        ? new UnitBackend({
            db: database,
            journal: codingJournal,
            installationId: resolved?.id ?? UNRESOLVED_INSTALLATION,
            namespaceDir: resolved?.namespaceDir ?? resolveJournalDir(config),
            runtimeDir: runtimeDir ?? tmpdir(),
            home: homedir(),
            ...(disabled !== undefined ? { disabled } : {}),
            ...(resolved === undefined || installationBlock !== null ? { unresolved: true } : {}),
            // Restore, journal and installation uncertainty stop every coding launch, whichever engine runs it.
            blocked: () => installationBlock ?? database.read((sqlite) => fenceBarrier(sqlite)),
            frozen: () => fenceStore.frozenNotice(),
            onEnded: () => orchestrator?.kick(),
            ...(forcedFallback ? { forced: true } : {}),
            onError: (error) => app?.log.error({ err: error }, 'Coding unit backend failed'),
            ...(config.mode === 'fake' ? codingUnits : {}),
          })
        : undefined
    if (unit) {
      process.stderr.write(backendLine(await unit.start()))
    }
    const installationId = installationBlock === null ? (resolved?.id ?? null) : null
    // Known once the vault is open; no program starts before.
    const codingMemory: { of?: (agentId: string) => string } = {}
    const coding = new CodingRuntime({
      boxes: buildAgentBoxes({
        ...{ config, db: database, installationId },
        onError: (error) => app?.log.error({ err: error }, 'A closed box for commands failed'),
      }),
      memory: (agentId) => codingMemory.of?.(agentId) ?? '',
      db: database,
      ingest,
      ...(unit ? { unit } : {}),
      // Frozen homes (unresolved or copied installation, lost journal) admit and signal nothing (decision 71); beyond that
      // a process row an inherited launch covers is never ours, and an unreadable history owns nothing.
      frozen: () => fenceStore.frozenNotice(),
      ...(config.mode === 'live'
        ? {
            ownsProcessRow: (runId: string) =>
              resolved !== undefined &&
              installationBlock === null &&
              codingJournal.ownsProcessRow(runId),
          }
        : {}),
      onOrphans: (names) =>
        fenceStore.set(
          'A coding service Score can’t account for is running',
          names.map((name) => ({
            kind: 'journal' as const,
            ref: `coding-unit:${name}`,
            journalN: null,
            detail: `The service ${name} carries this installation’s prefix but no journal launch owns it.`,
          })),
        ),
      locator: locatorForMode(config.mode, process.env),
      ...{ home: config.home, policy: rootPolicyFor(config, database) },
      onError: (error) => app?.log.error({ err: error }, 'Coding agent run failed'),
      onNote: (text) => app?.log.warn(text),
    })
    lifecycle.coding = coding
    // A CLI child dies with Score: turns still marked running are interrupted before anything else runs.
    await coding.recover()
    // Score's own runtime. Its open turns end here too, so nothing is admitted before every recovery is done (R2-12a).
    const common = {
      ...{ config, db: database, clock: madeUp?.clock, madeUp: madeUp?.programs !== undefined },
      onError: (error: unknown) => app?.log.error({ err: error }, 'Score agent run failed'),
      onNote: (text: string) => app?.log.warn(text),
      installationId,
    }
    const desks = buildDesks(common)
    lifecycle.desks = desks
    lifecycle.workApps = await buildWorkScreens({ ...common, ingest, media, desks, coding })
    const fake = fakeModeOf(config, madeUp?.clock ?? realClock)
    lifecycle.fakeMode = fake
    const score = buildScoreParts({
      madeUpReplies: fake?.replies,
      ...{ ...common, media, ingest, environment, coding, desks: desks.make },
      frozen: () => fenceStore.frozenNotice(),
      ...madeUp,
    })
    lifecycle.score = score.engine
    lifecycle.priceJob = score.priceJob
    lifecycle.appUpdates = score.appUpdates
    lifecycle.signIns = score.tools.mcp.signIns
    lifecycle.programs = score.tools.mcp.programs
    fake?.makeTeam(database, score.keys)
    await score.engine.recover()
    // The guarded port and the engine registry (RT.R1b) are built once: from here on only they hold the raw port, and every
    // consumer below gets `composite`. A step for a coding agent must reach the coding runtime, never Hermes.
    const engines = { db: database, coding, score: score.engine, desks: desks.screens }
    const guarded = enginePort({ port, ...engines })
    // Score's own tasks and repeating jobs (RT.R5-7). What a restart cut off ends here; they start as the last step below.
    const copySource =
      (config.mode === 'fake' ? hermesCopy : undefined) ?? createHermesCopySource(config, port)
    const work = buildScoreWork({
      source: fake ? fakeJobs(port) : copySource,
      ...{ db: database, ingest, guarded, provider: score.provider },
      onError: (error) => app?.log.error({ err: error }, 'Tasks and repeating jobs failed'),
    })
    lifecycle.work = work
    await work.recover()
    // Nothing is admitted yet, and what was open has ended.
    await removePastAgents({
      ...{ coding, db: database, ingest, onRemoved: desks.removed },
      frozen: () => fenceStore.frozenNotice(),
      onError: (error) => app?.log.error({ err: error }, 'Removing past agents failed'),
    })
    const composite = enginePort({ port: guarded, own: work.own })
    const executor = new Orchestrator({
      db: database,
      ingest,
      port: composite,
      access: new McpAccessStore(database),
      fence: fenceStore,
      codingFacts: coding.workerFacts(),
      // 3.13: the oracle runs only in folders the Workspace tab would allow (never Score's or Hermes's homes).
      checks: makeCheckSpawner(rootPolicyFor(config, database)),
      mcpAvailable: Boolean(config.remote),
      onError: (error) => app?.log.error({ err: error }, 'Orchestration executor failed'),
    })
    orchestrator = executor
    lifecycle.orchestrator = executor
    joinFakeHermes(port, executor)
    const outbox = new ApprovalOutbox({
      ...{ db: database, ingest },
      port: composite,
      onError: (error) => app?.log.error({ err: error }, 'Approval delivery failed'),
    })
    lifecycle.outbox = outbox
    const liveBridge =
      config.mode === 'live'
        ? {
            db: database,
            ingest,
            bootstrapHash: loadBridgeBootstrap(config.home),
            getCompatibility: () => adapter.status().compatibility,
            importScreenshot: createScreenshotImporter(config, media),
            rewind: rewindBroker,
          }
        : undefined
    const { knowledge, vaultIsNew } = await startKnowledge({
      ...{ config, db: database, ingest, lifecycle },
      warn: (object, message) => app?.log.warn(object, message),
    })
    const notes = knowledge ? { knowledge: new KnowledgeAgentApi(knowledge, database) } : {}
    const bridge = liveBridge && { ...liveBridge, ...notes }
    const boards = createBoards({ db: database, ingest })
    const apps = buildServerApps({
      ...{ config, db: database, ingest, media, port: composite, asks: score.asks },
      frozen: () => fenceStore.frozenNotice(),
      app: () => app,
      onError: (error) => app?.log.error({ err: error }, 'Apps failed'),
    })
    lifecycle.apps = apps
    // Nothing is admitted yet, so no turn can miss them.
    const parts = { port: composite, orchestrator: executor, boards, apps: apps.tools, ...notes }
    score.tools.connect(knowledge ? { ...parts, vault: knowledge } : parts)
    const networkDoor = buildNetworkDoor(config, webAssets !== undefined, () => app, doorParts)
    lifecycle.networkDoor = networkDoor
    codingMemory.of = joinCodingMemory(coding, database, knowledge)
    app = buildApp({
      config,
      port: composite,
      coding,
      ...{ score, desks, work, boards, apps },
      ...{ goals: fake?.goals, goalPlace: fake?.goalPlace, madeUpTelegram: fake?.telegram },
      code: fake?.code ?? codeOf(config, score),
      hermesCopy: copySource,
      ...(knowledge ? { knowledge } : {}),
      outbox,
      media,
      orchestrator: executor,
      ...(logger === undefined ? {} : { logger }),
      db: database,
      ingest,
      getEpoch: () => getEpoch(database),
      sessionStore: new SqliteSessionStore(database),
      ...(bridge ? { bridge } : {}),
      ...(https ? { https } : {}),
      ...{ ...(webAssets ? { webAssets } : {}), networkDoor },
    })
    lifecycle.app = app
    // What an earlier server left there is closed before anybody can ask.
    await app.code?.ready
    const token = app.pairing.createToken()
    if (config.remote) {
      bridgeApp = buildBridgeApp(
        bridge,
        outbox,
        logger ?? false,
        // The MCP server for agents (7.4d) is served on this loopback listener only.
        {
          db: database,
          access: new McpAccessStore(database),
          ingest,
          ...{ ...parts, ...(app.tellPhone ? { phone: app.tellPhone } : {}) },
        },
      )
      lifecycle.bridgeApp = bridgeApp
      try {
        if (listenBridge) await listenBridge(bridgeApp)
        else await bridgeApp.listen({ host: '127.0.0.1', port: config.remote.bridgePort })
      } catch (error) {
        throw new Error('Could not bind the loopback bridge listener', { cause: error })
      }
    }
    if (config.ignoredInsecureHttp) app.log.warn(INSECURE_FLAG_REMOVED)
    try {
      if (listen) await listen(app)
      else if (config.remote) {
        // One port, both protocols: TLS goes to the app, plain HTTP gets the setup guide.
        const guideApp = buildGuideApp(config, logger ?? false)
        lifecycle.guideApp = guideApp
        lifecycle.dualServer = await listenDual(app, guideApp, {
          host: config.host,
          port: config.port,
        })
      } else await app.listen({ host: config.host, port: config.port })
    } catch (error) {
      if (!config.remote) throw error
      throw new Error('Could not bind the browser listener', { cause: error })
    }
    await port.start(ingest)
    // Only now can runs be started or stopped: recover unfinished attempts, then work event-driven.
    await executor.start().then(() => coding.goOn())
    startHoldRecovery(app, lifecycle)
    const { hermes } = port.status()
    const warmTeam = startTeam({
      ...{ db: database, ingest },
      list: () => composite.engines.listAgents(),
      withoutHermes: hermes.neverSeen === true,
    }).catch(() => undefined)
    // Fake mode's examples are for the team room, so they wait for it; live warming stays off the startup path.
    if (fake) {
      await warmTeam
      const demo = { apps: apps.store, orchestrator: executor, vault: knowledge, vaultIsNew }
      await fake.seed({ ...{ db: database, media, port: composite }, ...demo })
      await knowledge?.moveRows()
    }
    await outbox.start()
    startBackgroundServices({
      config,
      app,
      db: database,
      ingest,
      outbox,
      port: composite,
      lifecycle,
    })
    work.start(app)
    apps.start()
    fake?.tell({
      ...{ db: database, port: composite },
      onError: (error) => app?.log.error({ err: error }, 'The story of fake mode failed'),
    })
    return {
      app,
      bridgeApp,
      ...{ pairingToken: token, networkDoor },
      orchestrator: executor,
      port: composite,
      ingest,
      db: database,
      installation: installationBlock === null ? installation : undefined,
      close,
    }
  } catch (error) {
    try {
      await close()
    } catch (closeError) {
      app?.log.error({ err: closeError }, 'Startup cleanup failed')
    }
    throw error
  }
}
