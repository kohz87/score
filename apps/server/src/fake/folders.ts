import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { getScoreAgent, patchScoreAgent } from '../domain/score-agents/store.ts'

// The folders of the example agents: small ones under the temporary folder, made at every start and gone with the server.
// Neutral content only; `.env` is there to show that the blocked list hides it.

const PREFIX = 'score-fake-ws-'
/** One of the team works without a folder, which the pages have to show too. */
const WITHOUT = 'designer'
const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAHnOcQAAAAABJRU5ErkJggg==',
  'base64',
)

function fill(dir: string, agentId: string): void {
  const files: Record<string, string | Buffer> = {
    'README.md': `# ${agentId} workspace\n\nExample project files.\n`,
    'src/index.ts': "export const hello = 'world'\n",
    'notes/todo.md': '- [ ] write the report\n- [ ] review the plan\n',
    'logo.png': PNG_1X1,
    '.gitignore': 'node_modules\n',
    '.env': 'EXAMPLE_TOKEN=not-a-real-secret\n',
    '.git/HEAD': 'ref: refs/heads/main\n',
  }
  for (const [name, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true })
    fs.writeFileSync(path.join(dir, name), content)
  }
}

/** Whether the folder is one of these, of an earlier start. One that the person chose is never replaced. */
const isOurs = (folder: string) => path.basename(path.dirname(folder)).startsWith(PREFIX)

/** Gives each of these agents a folder for as long as the server runs. Answers what takes them away. */
export function makeFolders(sqlite: DatabaseSync, agentIds: readonly string[], at: string) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), PREFIX)))
  const remove = () => {
    process.removeListener('exit', remove)
    fs.rmSync(base, { recursive: true, force: true })
  }
  // A server that is killed closes nothing.
  process.once('exit', remove)
  for (const id of agentIds) {
    if (id === WITHOUT) continue
    const agent = getScoreAgent(sqlite, id)
    if (!agent || (agent.workspace !== null && !isOurs(agent.workspace))) continue
    const dir = path.join(base, id)
    fill(dir, id)
    patchScoreAgent(sqlite, id, { workspace: dir }, at)
  }
  return remove
}
