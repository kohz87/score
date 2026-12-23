import { resolveJournalDir, type Config } from '../config.ts'
import type { ScoreDb } from '../db/index.ts'
import { resolveHermesHome } from '../hermes/index.ts'
import { deskFolders } from './base.ts'
import { defaultRootPolicy, type RootPolicy } from './policy.ts'

export type RootPolicyConfig = Pick<Config, 'home' | 'hermesHome'> &
  Partial<Pick<Config, 'mode' | 'journalDir' | 'workspaces'>>

/**
 * The folder rules of this server: the usual ones, its own home, both Hermes homes, the journal folder and, with its
 * database, the folders of the desks: a sign-in lies there. The desks' own rules are made without the database.
 */
export function rootPolicyFor(config: RootPolicyConfig, db?: ScoreDb): RootPolicy {
  const { home, hermesHome, journalDir, mode = 'live', workspaces } = config
  const policy = defaultRootPolicy(
    [home, resolveHermesHome(hermesHome), resolveHermesHome()],
    resolveJournalDir({ home, mode, journalDir }),
  )
  if (!db) return policy
  const always = policy.alsoForbidden ?? []
  return {
    ...policy,
    get desks() {
      return deskFolders({ mode, workspaces }, db)
    },
    // Read at every use: a person can choose another base while Score runs.
    get alsoForbidden() {
      return [...always, ...deskFolders({ mode, workspaces }, db)]
    },
  }
}
