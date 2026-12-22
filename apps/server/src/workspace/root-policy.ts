import { resolveJournalDir, type Config } from '../config.ts'
import { resolveHermesHome } from '../hermes/index.ts'
import { defaultRootPolicy, type RootPolicy } from './policy.ts'

export type RootPolicyConfig = Pick<Config, 'home' | 'hermesHome'> &
  Partial<Pick<Config, 'mode' | 'journalDir'>>

/** The folder rules of this server: the usual ones, its own home, both Hermes homes and the journal folder. */
export const rootPolicyFor = ({
  home,
  hermesHome,
  mode,
  journalDir,
}: RootPolicyConfig): RootPolicy =>
  defaultRootPolicy(
    [home, resolveHermesHome(hermesHome), resolveHermesHome()],
    resolveJournalDir({ home, mode: mode ?? 'live', journalDir }),
  )
