import { rmSync } from 'node:fs'
import type { Server } from 'node:net'
import type { FastifyInstance } from 'fastify'
import type { ConnectorPrograms } from './connector-programs/programs.ts'
import type { ApprovalOutbox } from './domain/approval-outbox.ts'
import type { Orchestrator } from './domain/orchestration/executor.ts'
import type { acquireHomeLock, ScoreDb } from './db/index.ts'
import type { HermesPort } from './hermes/index.ts'
import type { FakeMode } from './start-server-fake.ts'
import type { Ingest } from './hub/ingest.ts'
import type { NetworkDoor } from './network-door/door.ts'
import type { KnowledgeVault } from './knowledge/vault.ts'
import type { CodingRuntime } from './runtimes/coding/service.ts'
import type { AppUpdates } from './domain/app-updates/app-updates.ts'
import type { PriceJob } from './domain/prices/job.ts'
import type { SignIns } from './domain/connector-sign-in/sign-ins.ts'
import type { ScoreEngine } from './engines/registry.ts'
import type { ServerApps } from './start-server-apps.ts'
import type { ServerDesks } from './start-server-desks.ts'
import type { ScoreWork } from './start-server-work.ts'
import type { WorkApps } from './work-apps/types.ts'

interface DualServer {
  server: Server
  destroyConnections(): void
}

export class ServerLifecycle {
  app: FastifyInstance | undefined
  apps: ServerApps | undefined
  bridgeApp: FastifyInstance | undefined
  certificateRenewal: { stop(): void } | undefined
  coding: CodingRuntime | undefined
  db: ScoreDb | undefined
  deliverySweep: NodeJS.Timeout | undefined
  denialSweep: Promise<void> | undefined
  desks: ServerDesks | undefined
  dualServer: DualServer | undefined
  fakeMode: FakeMode | undefined
  fakeVaultDir: string | undefined
  guideApp: FastifyInstance | undefined
  holdRecovery: { stop(): Promise<void> } | undefined
  homeLock: ReturnType<typeof acquireHomeLock> | undefined
  ingest: Ingest | undefined
  knowledge: KnowledgeVault | undefined
  logRotation: NodeJS.Timeout | undefined
  networkDoor: NetworkDoor | undefined
  orchestrator: Orchestrator | undefined
  outbox: ApprovalOutbox | undefined
  port: HermesPort | undefined
  priceJob: PriceJob | undefined
  appUpdates: AppUpdates | undefined
  programs: Pick<ConnectorPrograms, 'close'> | undefined
  signIns: Pick<SignIns, 'start' | 'stop'> | undefined
  retention: NodeJS.Timeout | undefined
  score: ScoreEngine | undefined
  spendSnapshots: NodeJS.Timeout | undefined
  work: ScoreWork | undefined
  workApps: Pick<WorkApps, 'close'> | undefined
  stopping = false
  private closing: Promise<void> | undefined
  // Background jobs that touch the database or the adapter after an await (samplers, sweeps). Shutdown stops new ones,
  // waits for these, and only then closes ingest and SQLite.
  private readonly jobs = new Set<Promise<unknown>>()

  track(job: Promise<unknown>): void {
    const settled = job.then(
      () => undefined,
      () => undefined,
    )
    this.jobs.add(settled)
    void settled.then(() => this.jobs.delete(settled))
  }

  private async drainJobs(): Promise<void> {
    while (this.jobs.size > 0) await Promise.all([...this.jobs])
  }

  private async closeResources(): Promise<void> {
    this.stopping = true
    // First of all: no task and no repeating job starts any more. A start that is being stored is joined with the other jobs.
    const fake = this.fakeMode?.stop()
    if (fake) this.track(fake)
    if (this.work) this.track(this.work.close())
    // Before Git refuses and the agents are cut off: a goal at work would take either for its own trouble and pause over it.
    if (this.app?.goals) this.track(this.app.goals.close())
    // Joined too, whatever else fails: what an app asked is stored with what it used.
    if (this.apps) this.track(this.apps.close())
    // While the sandboxes are open, for its commands and Git end there. Joined too, whatever else fails.
    const code = this.app?.code?.close()
    if (code) this.track(code)
    clearInterval(this.retention)
    clearInterval(this.logRotation)
    this.certificateRenewal?.stop()
    // An attempt already awaiting the adapter is joined with the other jobs before ingest and SQLite close.
    if (this.holdRecovery) this.track(this.holdRecovery.stop())
    clearInterval(this.spendSnapshots)
    clearInterval(this.deliverySweep)
    // Joined too: a check that is running ends its request now and writes nothing more.
    if (this.priceJob) this.track(this.priceJob.stop())
    if (this.appUpdates) this.track(this.appUpdates.stop())
    // Joined too: a new token that isn't stored would be lost.
    if (this.signIns) this.track(this.signIns.stop())
    try {
      await this.knowledge?.close()
      if (this.fakeVaultDir) rmSync(this.fakeVaultDir, { recursive: true, force: true })
    } catch {
      // best effort: the vault's files are the owner's and are never removed (only the fake mode's temp copy)
    }
    try {
      try {
        await this.orchestrator?.close()
        await code
        await this.score?.close()
        // After the agents: nobody opens one any more.
        await this.desks?.close()
        await this.programs?.close()
        await this.coding?.close()
        // After its turns, each of which ends its own.
        await this.workApps?.close()
        this.fakeMode?.removeFolders()
        await this.outbox?.stop()
      } finally {
        await this.denialSweep
        await this.port?.stop()
      }
    } finally {
      try {
        try {
          // Its connections end here: an open stream would hold the app's close.
          await this.networkDoor?.stop()
          await this.bridgeApp?.close()
        } finally {
          // Stop accepting first, but wait for the sockets only after the apps dropped the connections they were
          // handed (open streams would otherwise hold the close forever).
          const listener = this.dualServer
          const stopped = listener?.server.listening
            ? new Promise<void>((resolve) => listener.server.close(() => resolve()))
            : undefined
          try {
            await this.app?.close()
          } finally {
            try {
              await this.guideApp?.close()
            } finally {
              listener?.destroyConnections()
              await stopped
            }
          }
        }
      } finally {
        try {
          await this.drainJobs()
          await this.ingest?.close()
          await this.drainJobs()
        } finally {
          this.closeDatabase()
        }
      }
    }
  }

  private closeDatabase(): void {
    try {
      this.db?.close()
    } finally {
      this.homeLock?.release()
    }
  }

  close(): Promise<void> {
    this.closing ??= this.closeResources()
    return this.closing
  }
}
