import type { CodingModelsResponse, CodingUsage } from '@score/contract'
import { HttpError } from '../../errors.ts'
import type { RootPolicy } from '../../workspace/policy.ts'
import { isSwitched, readSwitch } from '../../engines/switches.ts'
import type { CliLocator } from './cli.ts'
import { CodingPlaces } from './places.ts'
import { CodingSignIn } from './sign-in.ts'
import type { ActiveRun, CodingRuntimeDeps } from './service-types.ts'
import type { BackendStatus } from './unit-backend.ts'

export class CodingRuntimeBase {
  protected readonly active = new Map<string, ActiveRun>()
  protected readonly queues = new Map<string, Promise<void>>()
  /** Terminal results that are being saved in the background after the first attempts failed (S3-004). */
  protected readonly deliveries = new Map<string, Promise<void>>()
  protected closed = false
  protected readonly usageCache = new Map<string, { at: number; value: CodingUsage }>()
  /** When a program last answered its limits command with something that is no reading. */
  protected readonly usageRefused = new Map<string, number>()
  protected readonly modelsCache = new Map<string, { at: number; value: CodingModelsResponse }>()
  protected readonly shownProblems = new Map<string, { at: number; problem: string | null }>()
  protected readonly admissions = new Map<string, Promise<void>>()
  protected readonly reapers = new Map<string, Promise<boolean>>()
  protected readonly wakers = new Set<() => void>()

  /** One turn at a time, or as many as the person set, for all agents of a switched program together (RT.CC-1). */
  protected readonly places: CodingPlaces

  /** Codex's sign-in with ChatGPT (RT.CX-1). */
  readonly signIn: CodingSignIn

  constructor(protected readonly deps: CodingRuntimeDeps) {
    this.places = new CodingPlaces((runtime) =>
      isSwitched(runtime) ? readSwitch(deps.db.sqlite, runtime).atOnce : null,
    )
    this.signIn = new CodingSignIn({
      locator: deps.locator,
      ...(deps.graceMs === undefined ? {} : { graceMs: deps.graceMs }),
    })
  }

  /** How coding runs are launched right now, with the capability check behind it (docs/API-CONTRACT.md §8). */
  backend(): BackendStatus {
    const status = this.deps.unit?.status ?? {
      kind: 'process-group' as const,
      checks: [],
      checkedAt: new Date().toISOString(),
      note: 'Runs without a supervisor: tools a coding CLI started may keep running until Score restarts and stops them.',
    }
    const frozen = this.deps.frozen?.() ?? null
    if (frozen === null) return status
    // The card says why nothing runs and what to do (docs/WRITING.md); the checks stay as they were.
    return {
      ...status,
      note: frozen,
      checks: [...status.checks, { name: 'history', ok: false, detail: frozen }],
    }
  }
  /** "Check again": reruns the capability check; new runs follow its answer. */
  async checkBackend(): Promise<BackendStatus> {
    return this.deps.unit ? this.deps.unit.check() : this.backend()
  }

  get locator(): CliLocator {
    return this.deps.locator
  }
  get policy(): RootPolicy {
    return this.deps.policy
  }

  protected assertOpen(): void {
    if (this.closed)
      throw new HttpError(
        503,
        'shutting_down',
        'Score is shutting down. Try again once it has restarted.',
        { cause: 'restart' },
      )
  }
}
