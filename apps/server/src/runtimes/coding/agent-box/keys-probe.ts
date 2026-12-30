import { spawn } from 'node:child_process'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Writable } from 'node:stream'
import { confinedCommand, DEFAULT_PATH, type Confinement } from '../../confine/args.ts'
import { keyFiles, noKeysFilter } from '../../confine/no-keys.ts'
import { closeBound, openBound } from '../../confine/open-bound.ts'

// Before the first box: is the kernel's keyring really shut in one (AB-8)? A program in it tries, and only "not permitted" counts for each
// call. Outside, the same calls are answered otherwise. None of them reads or makes a key, and the ones for sockets open none that is used.

const TIMEOUT_MS = 20_000
const FOLDERS = 3
const TRY = `
import ctypes, mmap, os, platform, signal
libc = ctypes.CDLL(None, use_errno=True)
first, socket = {'x86_64': (248, 41), 'aarch64': (217, 198)}[platform.machine()]
def call(number, *args):
    ctypes.set_errno(0)
    libc.syscall(ctypes.c_long(number), *[ctypes.c_long(a) for a in args])
    return ctypes.get_errno()
print(call(first, 0, 0, 0, 0, 0), call(first + 1, 0, 0, 0, 0), call(first + 2, 0, -3, 0, 0, 0))
# A socket of the kernel's ciphers, and io_uring_setup without what it needs.
print(call(socket, 38, 5, 0), call(425, 0, 0))
def old(*words):
    # The 32-bit way, by int 0x80, in a process of its own: a kernel without that way ends it, and then it is shut too.
    child = os.fork()
    if child == 0:
        number, one, two, three = [(word & 0xffffffff).to_bytes(4, 'little') for word in words]
        code = mmap.mmap(-1, 4096, prot=7)
        code.write(b'\\x53\\xb8' + number + b'\\xbb' + one + b'\\xb9' + two + b'\\xba' + three + b'\\xcd\\x80\\x5b\\xc3')
        said = ctypes.CFUNCTYPE(ctypes.c_int)(ctypes.addressof(ctypes.c_char.from_buffer(code)))()
        os._exit(1 if said == -1 else 0)
    _, how = os.waitpid(child, 0)
    return 1 if how == signal.SIGSEGV or how == signal.SIGSEGV | 128 or os.waitstatus_to_exitcode(how) == 1 else 0
# keyctl, socket and io_uring_setup, and socketcall, which reads what it opens from memory: nothing is there.
tries = [(288, 0, -3, 0), (359, 38, 5, 0), (425, 0, 0, 0), (102, 1, 0, 0)] if platform.machine() == 'x86_64' else []
print(all(old(*words) for words in tries))
for path in ('/proc/keys', '/proc/key-users'):
    try:
        print(len(open(path).read()))
    except OSError:
        print(0)
`

const SHUT = '1 1 1\n1 1\nTrue\n0\n0\n'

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
      child.on('close', (code) => resolve(code === 0 && said === SHUT))
    })
  } catch {
    return false
  } finally {
    closeBound(open)
    rmSync(workspace, { recursive: true, force: true })
  }
}
