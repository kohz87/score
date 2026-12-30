import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { fileReader } from '../../src/telegram/files.ts'
import type { AgentWorkspaces } from '../../src/workspace/agent-workspace.ts'
import { Workspace } from '../../src/workspace/workspace.ts'
import { home, policy, root, setupWorkspace } from '../workspace/workspace-fixtures.ts'

// NEW RF-14: the person's own app shows a file of the project that a run worked in, as the page does. Telegram never gets one, and
// neither ever takes the file of the same name from the agent's own folder instead.

setupWorkspace()

test('a file of a project goes to the app and not to Telegram; one of the agent’s own folder goes to both', async () => {
  const own = join(home, 'own')
  mkdirSync(own)
  writeFileSync(join(own, 'plan.md'), 'mine')
  writeFileSync(join(root, 'plan.md'), 'of the project')
  const open = (folder: string) => Workspace.open(folder, policy)
  const workspaces = {
    info: async () => ({ root: own, available: true, reason: null, cwd: own }),
    alias: () => null,
    open: () => open(own),
    openNamed: (_: string, name: string) =>
      name === 'of:there' ? open(root) : name === 'of:home' ? open(own) : Promise.reject(new Error('no such folder')), // prettier-ignore
  } as unknown as AgentWorkspaces
  const deps = { media: { read: () => null }, workspaces }
  const read = async (projects: boolean, path: string, folder: string) => {
    const from = { agentId: 'coder', path, folder }
    const file = await fileReader({ ...deps, projects })({ kind: 'file', name: 'plan.md', from })
    return typeof file === 'string' ? file : file.bytes.toString()
  }
  const inScore = 'The file “plan.md” is in Score.'
  for (const path of ['plan.md', join(root, 'plan.md')]) {
    expect(await read(true, path, 'of:there')).toBe('of the project')
    expect(await read(false, path, 'of:there')).toBe(inScore)
  }
  for (const projects of [true, false]) {
    expect(await read(projects, 'plan.md', 'of:home')).toBe('mine')
    expect(await read(projects, join(own, 'plan.md'), 'of:there')).toBe('mine')
    expect(await read(projects, 'plan.md', 'of:unknown')).toBe(inScore)
  }
})
