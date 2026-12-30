import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { TurnBox } from './agent-box/agent-box.ts'
import { noBox } from './agent-box/availability.ts'
import type { driverFor } from './drivers.ts'
import { CodingRuntimeLaunch } from './service-launch.ts'
import type { ActiveRun } from './service-types.ts'
import type { StoredCodingAgent } from './store.ts'

type Driver = ReturnType<typeof driverFor>

/** The closed box in which commands of a turn run without asking (decision 266). */
export abstract class CodingRuntimeBox extends CodingRuntimeLaunch {
  /** Whether a person watches this turn, so that somebody can be asked about what leaves the box. */
  protected abstract watchedJob(entry: ActiveRun): string | null

  /** Null: this turn has none, and its commands ask as before. */
  protected async boxOf(
    entry: ActiveRun,
    agent: StoredCodingAgent,
    driver: Driver,
    folder: string,
  ): Promise<TurnBox | null> {
    const { boxes, db, onError } = this.deps
    if (!boxes || !agent.boxCommands || !driver.box || agent.permission !== 'workspace-write')
      return null
    if (entry.owner || !this.deps.ingest.onCommitted || this.watchedJob(entry) === null) return null
    if (noBox(boxes, driver, (await this.deps.locator.detect(driver)).version, folder) !== null)
      return null
    try {
      const box = await boxes.begin({ agentId: agent.id, runId: entry.runId, folder })
      entry.endBox = box.end
      db.sqlite
        .prepare('INSERT INTO coding_box_runs (run_id) VALUES (?) ON CONFLICT DO NOTHING')
        .run(entry.runId)
      return box
    } catch (error) {
      onError?.(error)
      await entry.endBox?.()
      return null
    }
  }
}

/** The settings of a turn with what its box needs before a command, in a file that goes with the box. */
export function boxSettings(box: TurnBox, content: string): string {
  const settings = JSON.parse(content) as { hooks?: { PreToolUse?: object[] } }
  const PreToolUse = [...(settings.hooks?.PreToolUse ?? []), ...box.hooks]
  const file = join(box.dir, 'settings.json')
  writeFileSync(file, JSON.stringify({ ...settings, hooks: { ...settings.hooks, PreToolUse } }), {
    mode: 0o600,
  })
  return file
}
