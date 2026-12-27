import type { AppNote, KnowledgeInfo } from '@score/contract'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { rowsOf, type Joined } from '../score/join-helpers.ts'
import { linkPhone, withDoor } from './door-helpers.ts'
import type { MadeUpPhone } from './made-up-phone.ts'
import odd from '../fixtures/phone/odd-notes.json' with { type: 'json' }

export const ODD = odd.notes
export const PNG = Buffer.from(
  /base64,([^)]+)/.exec(ODD.find(({ name }) => name === 'a picture alone')!.raw)![1]!,
  'base64',
)

/** Every file of Knowledge with its bytes, without Git's own and those that Score is about to put in place. */
export function filesIn(root: string): Record<string, string> {
  if (!existsSync(root)) return {}
  return Object.fromEntries(
    readdirSync(root, { recursive: true, withFileTypes: true })
      .filter((one) => one.isFile())
      .map((one) => join(one.parentPath, one.name).slice(root.length + 1))
      .filter((path) => !path.startsWith('.git/') && !path.endsWith('.tmp'))
      .sort()
      .map((path) => [path, readFileSync(join(root, path), 'latin1')]),
  )
}
export const rootOf = async (score: Joined) =>
  (await score.api<KnowledgeInfo>('GET', '/api/knowledge')).vault

export async function withNotes() {
  const { score } = await withDoor()
  const phone = await linkPhone(score)
  const root = await rootOf(score)
  return {
    ...{ score, phone, root },
    /** Somebody writes a file outside of Score. */
    put(path: string, text: string | Buffer) {
      mkdirSync(dirname(join(root, path)), { recursive: true })
      writeFileSync(join(root, path), text)
    },
    file: (path: string) => readFileSync(join(root, path), 'utf8'),
    open: (path: string) => open(phone, path),
    acts: () => rowsOf(score, 'SELECT act, agent_id, detail FROM phone_acts ORDER BY n').map((one) => Object.values(one)), // prettier-ignore
  }
}
export const open = (phone: MadeUpPhone, path: string) =>
  phone.good<AppNote>('GET', `/notes/one?path=${encodeURIComponent(path)}`)
export const newNote = async (phone: MadeUpPhone, title: string, text = `# ${title}\n`) =>
  (await phone.good('POST', '/notes', { key: randomUUID(), folder: '', title, text })).id as string
