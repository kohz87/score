import fs from 'node:fs'
import fsp from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
import path from 'node:path'
import { onTestFinished } from 'vitest'
import { CHAT, copies, type Copies } from './helpers.ts'

// A goal's copy that is removed and kept (decision 259), and a second disk for Score's data.

export const DAY = 86_400_000

export async function started(levels = 0, h = copies()) {
  const { copy } = await h.copies.startJob(CHAT, { seen: await h.copies.look(CHAT), levels })
  const put = (name: string, text = 'x') => {
    fs.mkdirSync(path.dirname(path.join(copy.root, name)), { recursive: true })
    fs.writeFileSync(path.join(copy.root, name), text)
  }
  const kept = path.join(h.at.home, 'removed-copies')
  return { h, copy, put, kept, mine: path.join(kept, copy.id, 'copy') }
}
export const yes = async (h: Copies, id: string) =>
  h.copies.remove(id, { evenWork: (await h.copies.lost(id)).seen })
export function failing(
  name: 'rename' | 'open' | 'mkdir' | 'rmdir',
  code: string,
  isIt: (at: string) => boolean,
) {
  const real = fsp[name] as (...args: unknown[]) => Promise<unknown>
  const put = (to: unknown) => {
    Object.assign(fsp, { [name]: to })
    syncBuiltinESMExports()
  }
  const undo = () => put(real)
  onTestFinished(undo)
  put((...args: unknown[]) =>
    args.some((one) => isIt(String(one)))
      ? Promise.reject(Object.assign(new Error(code), { code }))
      : real(...args),
  )
  return undo
}

const FAR = '/dev/shm'
export const isFar = fs.existsSync(FAR) && fs.statSync(FAR).dev !== fs.statSync(process.env['TMPDIR'] ?? '/tmp').dev // prettier-ignore
export function far(): string {
  const home = fs.mkdtempSync(path.join(FAR, 'score-test-'))
  onTestFinished(() => fs.rmSync(home, { recursive: true, force: true }))
  return home
}
