import { randomUUID } from 'node:crypto'
import { mkdtempSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Config } from './config.ts'
import type { ScoreDb } from './db/index.ts'
import type { Ingest } from './hub/ingest.ts'
import { blankSteps } from './runtimes/coding/memory/blank-steps.ts'
import { blankNote } from './runtimes/score/blank-note.ts'
import { KnowledgeVault } from './knowledge/vault.ts'
import type { ServerLifecycle } from './start-server-lifecycle.ts'

/** A deleted note goes from the steps of every agent that wrote it, whichever program it is. */
export const blankAll: typeof blankNote = (...note) => [
  ...blankNote(...note),
  ...blankSteps(...note),
]

/** Opens the vault of notes. Undefined when it can't be opened; `vaultIsNew`: it goes away with the server. */
export async function startKnowledge({
  config,
  db,
  ingest,
  lifecycle,
  warn,
}: {
  config: Config
  db: ScoreDb
  ingest: Ingest
  lifecycle: ServerLifecycle
  warn(this: void, object: unknown, message: string): void
}): Promise<{ knowledge: KnowledgeVault | undefined; vaultIsNew: boolean }> {
  // Fake mode (tests, e2e, demos) gets a throwaway seeded vault unless SCORE_VAULT names one.
  let fakeVaultDir: string | undefined
  if (config.mode === 'fake' && !config.vault) {
    fakeVaultDir = mkdtempSync(join(tmpdir(), 'score-fake-vault-'))
    lifecycle.fakeVaultDir = fakeVaultDir
  }
  const vaultIsNew = fakeVaultDir !== undefined
  const knowledge = new KnowledgeVault({
    vault: config.vault ?? fakeVaultDir ?? join(homedir(), 'score-vault'),
    db,
    emit: (change) =>
      ingest.submit({
        source: 'knowledge',
        identity: randomUUID(),
        apply: () => [{ type: 'knowledge.changed', data: change }],
      }),
    log: { warn },
    write: (apply) =>
      ingest.submit({
        source: 'knowledge',
        identity: randomUUID(),
        apply: ({ sqlite }) => apply(sqlite),
      }),
    blank: blankAll,
    seed: vaultIsNew,
    stateDir: join(config.home, 'knowledge'),
  })
  lifecycle.knowledge = knowledge
  try {
    await knowledge.start()
    return { knowledge, vaultIsNew }
  } catch (error) {
    // A vault that cannot be created (permissions, read-only disk) must not stop the rest of Score.
    process.stderr.write(`Knowledge is unavailable: ${String(error)}\n`)
    await knowledge.close()
    lifecycle.knowledge = undefined
    return { knowledge: undefined, vaultIsNew }
  }
}
