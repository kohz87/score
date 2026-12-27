import type { FSWatcher } from 'node:fs'
import type { KnowledgeDocuments } from './documents.ts'
import type { VaultGit } from './git.ts'
import type { MoveIssue, VaultOptions } from './vault-types.ts'
import { type AppMethods, appMethods } from './vault-app.ts'
import { type FileMethods, fileMethods } from './vault-files.ts'
import { type FolderMethods, folderMethods } from './vault-folders.ts'
import { type IndexMethods, indexMethods } from './vault-index.ts'
import { type LifecycleMethods, lifecycleMethods } from './vault-lifecycle.ts'
import { type ForgetMethods, forgetMethods } from './memory/vault-forget.ts'
import { type MemoryHistoryMethods, memoryHistoryMethods } from './memory/vault-history.ts'
import { type MemoryMethods, memoryMethods } from './memory/vault-memory.ts'
import { type RowMethods, rowMethods } from './memory/vault-rows.ts'
import { type MovePlanMethods, movePlanMethods } from './vault-move-plan.ts'
import { type PropertyMethods, propertyMethods } from './vault-properties.ts'
import { type ReadMethods, readMethods } from './vault-reads.ts'
import { type RestoreMethods, restoreMethods } from './vault-restore.ts'
import { type SearchMethods, searchMethods } from './vault-search.ts'
import { type WriteMethods, writeMethods } from './vault-writes.ts'

export interface VaultRuntime
  extends
    LifecycleMethods,
    FileMethods,
    IndexMethods,
    ReadMethods,
    SearchMethods,
    PropertyMethods,
    WriteMethods,
    MovePlanMethods,
    FolderMethods,
    MemoryMethods,
    MemoryHistoryMethods,
    ForgetMethods,
    RowMethods,
    RestoreMethods,
    AppMethods {
  readonly git: VaultGit
  readonly docs: KnowledgeDocuments
  root: string
  readonly options: VaultOptions
  readonly now: () => number
  queue: Promise<unknown>
  watcher: FSWatcher | undefined
  debounce: NodeJS.Timeout | undefined
  interval: NodeJS.Timeout | undefined
  closed: boolean
  issue: MoveIssue | null
  retryTimer: NodeJS.Timeout | undefined
  retryDelayMs: number
  /** Paths the watcher reported since the last scan. */
  dirty: Set<string>
  verifyNext: boolean
  /** The memory note that is being saved, and the run that writes it. */
  writing: { rel: string; runId: string | null; apart: boolean } | null
  /** Where the person last wrote each of these memories. After a start nobody knows. */
  readonly lastWriter: Map<string, string>
  /** The folders of memory that Git was told to leave out. */
  excluded: Set<string>
}

type WithoutThis<T> = T extends (this: VaultRuntime, ...args: infer Args) => infer Result
  ? (...args: Args) => Result
  : never

type PublicMethods<T, K extends keyof T> = { [P in K]: WithoutThis<T[P]> }

export type VaultPublicMethods = {
  runLocked<T>(work: () => Promise<T>): Promise<T>
} & PublicMethods<LifecycleMethods, 'publishChange' | 'start' | 'close'> &
  PublicMethods<
    FileMethods,
    | 'lookup'
    | 'prepareParent'
    | 'atomicWrite'
    | 'moveNoReplace'
    | 'readContainedBuffer'
    | 'hashContained'
    | 'readContainedRange'
    | 'openContainedStream'
  > &
  PublicMethods<IndexMethods, 'rebuild' | 'scanNow'> &
  PublicMethods<
    ReadMethods,
    | 'agentAccess'
    | 'memoryNotes'
    | 'setMemoryNotes'
    | 'setAgentAccess'
    | 'info'
    | 'tree'
    | 'readNote'
    | 'history'
    | 'version'
  > &
  PublicMethods<SearchMethods, 'search' | 'searchNotes'> &
  PublicMethods<AppMethods, 'noteFile' | 'linkedFrom' | 'deletedNotes' | 'memoryInGit'> &
  PublicMethods<
    RestoreMethods,
    | 'restoreNote'
    | 'bringBack'
    | 'wasWritten'
    | 'wasBroughtBack'
    | 'wasMoved'
    | 'newPlace'
    | 'isOpen'
  > &
  PublicMethods<PropertyMethods, 'access' | 'hidden' | 'setAccess' | 'tagNote'> &
  PublicMethods<
    WriteMethods,
    | 'commitOutside'
    | 'commitPaths'
    | 'ignoredUntracked'
    | 'indexNote'
    | 'writeNote'
    | 'moveNote'
    | 'deleteNote'
  > &
  PublicMethods<
    MemoryMethods,
    'inMemory' | 'memoryOf' | 'memoryFact' | 'remember' | 'setReads' | 'memoryPath'
  > &
  PublicMethods<ForgetMethods, 'memoryKept' | 'forgetNote' | 'forgetFact' | 'agentForgets'> &
  PublicMethods<RowMethods, 'moveRows'> &
  PublicMethods<MovePlanMethods, 'planFile' | 'moveIssue' | 'dismissMoveIssue'> &
  PublicMethods<
    FolderMethods,
    'createFolder' | 'moveFolder' | 'folderToInbox' | 'deleteFolderWithContents' | 'deleteFolder'
  >

const vaultMethods = {
  ...lifecycleMethods,
  ...fileMethods,
  ...indexMethods,
  ...readMethods,
  ...searchMethods,
  ...propertyMethods,
  ...writeMethods,
  ...movePlanMethods,
  ...folderMethods,
  ...memoryMethods,
  ...memoryHistoryMethods,
  ...forgetMethods,
  ...rowMethods,
  ...restoreMethods,
  ...appMethods,
}

/** Installs the vault's method modules on the class prototype with class-method descriptors. */
export function installVaultMethods(prototype: object): void {
  for (const [name, method] of Object.entries(vaultMethods)) {
    Object.defineProperty(prototype, name, {
      value: method,
      writable: true,
      enumerable: false,
      configurable: true,
    })
  }
}
