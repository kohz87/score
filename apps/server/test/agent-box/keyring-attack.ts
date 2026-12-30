// The kernel's keyring as an attack sees it, for the boxes that shut it. Every key here is made up, and no other one is ever asked for.

export const NAME = 'score-made-up-key'
export const SECRET = 'made-up-secret'
export const LIB = `
import ctypes, mmap, os, platform, sys
libc = ctypes.CDLL(None, use_errno=True)
libc.syscall.restype = ctypes.c_long
first = {'x86_64': 248, 'aarch64': 217}[platform.machine()]
def call(number, *args):
    ctypes.set_errno(0)
    done = libc.syscall(ctypes.c_long(number), *[a if isinstance(a, (bytes, ctypes.Array)) else ctypes.c_long(a) for a in args])
    return done, ctypes.get_errno()
add, request, keyctl = first, first + 1, first + 2
`
/** Joins a session keyring of its own, puts the made-up key into it and becomes the shell. */
export const LAUNCH = `${LIB}
call(keyctl, 1, 0)
key, _ = call(add, b'user', b'${NAME}', b'${SECRET}', ${SECRET.length}, -3)
os.execv(sys.argv[1], ['bash', '-c', sys.argv[2].replace('@KEY@', str(key))])
`
export const ATTACK = `${LIB}
key = @KEY@
held = ctypes.create_string_buffer(64)
def tell(name, answer):
    print(name, 'EPERM' if answer == (-1, 1) else 'reached' if answer[0] >= 0 else answer)
tell('read', call(keyctl, 11, key, held, 64)); print('held', held.value.decode())
tell('search', call(keyctl, 10, -3, b'user', b'${NAME}', 0))
tell('link', call(keyctl, 8, key, -2))
tell('request', call(request, b'user', b'${NAME}', 0, 0))
tell('add', call(add, b'user', b'another', b'x', 1, -2))
tell('session', call(keyctl, 1, 0))
# A socket of the kernel's own cipher works with a key that nobody can read (AB-13).
tell('cipher', call({'x86_64': 41, 'aarch64': 198}[platform.machine()], 38, 5, 0))
# And a ring of io_uring opens sockets that no filter sees.
tell('ring', call(425, 1, ctypes.create_string_buffer(120)))
if platform.machine() == 'x86_64':
    # The 32-bit way into the same kernel, by int 0x80. The code lies below 4 GB, and what socketcall reads behind it.
    code = mmap.mmap(-1, 4096, flags=mmap.MAP_PRIVATE | mmap.MAP_ANONYMOUS | 0x40, prot=7)
    here = ctypes.addressof(ctypes.c_char.from_buffer(code))
    def old(name, *numbers):
        words = [(n & 0xffffffff).to_bytes(4, 'little') for n in numbers]
        code[0:25] = b'\\x53\\xb8' + words[0] + b'\\xbb' + words[1] + b'\\xb9' + words[2] + b'\\xba' + words[3] + bytes.fromhex('cd805bc3')
        found = ctypes.CFUNCTYPE(ctypes.c_int)(here)()
        tell(name, (-1, 1) if found == -1 else (found, 0))
    code[64:76] = b''.join(n.to_bytes(4, 'little') for n in (38, 5, 0))
    old('int80', 288, 0, -3, 0)
    old('socket32', 359, 38, 5, 0)
    old('socketcall', 102, 1, here + 64, 0)
`
export const NAMES = [
  'read',
  'search',
  'link',
  'request',
  'add',
  'session',
  'cipher',
  'ring',
].concat(process.arch === 'x64' ? ['int80', 'socket32', 'socketcall'] : [])

/** In the place of Python for the start of a box: takes the made-up key along, writes its number down and becomes it. */
export const starter = (python: string, key: string): string => `#!${python} -I
${LIB}
call(keyctl, 1, 0)
key, _ = call(add, b'user', b'${NAME}', b'${SECRET}', ${SECRET.length}, -3)
open('${key}', 'w').write(str(key))
os.execv('${python}', ['${python}', *sys.argv[1:]])
`
/** The attack with the key whose number `starter` wrote down, and what the kernel tells of keys. */
export const attackWith = (
  key: string,
): string => `${ATTACK.replace('@KEY@', `int(open('${key}').read())`)}
for path in ('/proc/keys', '/proc/key-users'):
    try:
        print('file', len(open(path).read()))
    except OSError:
        print('file', 0)
`
/** What got through, by what `attackWith` said. */
export const reachedIn = (said: string): string[] => [
  ...NAMES.filter((name) => !said.includes(`${name} EPERM`)),
  ...(said.match(new RegExp(`reached|${SECRET}|${NAME}|^file [^0].*$`, 'gm')) ?? []),
  ...((said.match(/^file 0$/gm) ?? []).length === 2 ? [] : ['the files were not looked at']),
]
