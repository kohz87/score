import { spawn } from 'node:child_process'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Writable } from 'node:stream'
import { confinedCommand, DEFAULT_PATH, type Confinement } from '../../confine/args.ts'
import { keyFiles, noKeysFilter } from '../../confine/no-keys.ts'
import { closeBound, openBound } from '../../confine/open-bound.ts'

// Before the first box: is the kernel's keyring really shut in one (AB-8)? A program in it tries, and only "not permitted" counts for each
// call. Outside, the same three calls are answered otherwise. None of them reads or makes a key.

const TIMEOUT_MS = 20_000
const FOLDERS = 3
const TRY = `
import ctypes, platform
libc = ctypes.CDLL(None, use_errno=True)
first = {'x86_64': 248, 'aarch64': 217}[platform.machine()]
def call(number, *args):
    ctypes.set_errno(0)
    libc.syscall(ctypes.c_long(number), *[ctypes.c_long(a) for a in args])
    return ctypes.get_errno()
print(call(first, 0, 0, 0, 0, 0), call(first + 1, 0, 0, 0, 0), call(first + 2, 0, -3, 0, 0, 0))
for path in ('/proc/keys', '/proc/key-users'):
    try:
        print(len(open(path).read()))
    except OSError:
        print(0)
`

/** Never rejects. `filter`: a test gives another. */
export async function keysAreShut(
  bwrap: string,
  python: string,
  filter: Buffer | null = noKeysFilter(),
): Promise<boolean> {
  if (!filter) return false
  const workspace = realpathSync(mkdtempSync(join(tmpdir(), 'score-keys-')))
  let open: number[] = []
  try {
    const confinement: Confinement = {
      ...{ program: realpathSync(python), args: ['-I', '-c', TRY], programFolders: [] },
      ...{ workspace, workspaceWritable: false, noKeys: keyFiles() },
      ...{ network: false, resolvConf: null, home: '/home/agent', env: { PATH: DEFAULT_PATH } },
    }
    open = openBound(confinement)
    const { file, args, env } = confinedCommand(bwrap, confinement, { folders: FOLDERS })
    const child = spawn(file, args, {
      ...{ cwd: '/', env, timeout: TIMEOUT_MS, killSignal: 'SIGKILL' as const },
      stdio: ['ignore', 'pipe', 'ignore', ...open, 'pipe'],
    })
    const way = child.stdio[FOLDERS + open.length] as Writable
    way.on('error', () => undefined)
    way.end(filter)
    let said = ''
    child.stdout?.on('data', (bytes) => (said += String(bytes)))
    return await new Promise<boolean>((resolve) => {
      child.on('error', () => resolve(false))
      child.on('close', (code) => resolve(code === 0 && said === '1 1 1\n0\n0\n'))
    })
  } catch {
    return false
  } finally {
    closeBound(open)
    rmSync(workspace, { recursive: true, force: true })
  }
}
