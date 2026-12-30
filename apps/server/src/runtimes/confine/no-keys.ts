import { existsSync } from 'node:fs'

// The kernel's keyring isn't in any namespace: without this a program in a box can read and use the keys of the person's session (AB-8).
// A socket of the kind AF_ALG would let it work with such a key without reading it (AB-13), and a ring of io_uring opens sockets that no
// filter sees, so both are refused too. The filter is what `bwrap --seccomp` takes: the kernel's own small programs (struct sock_filter), for this one purpose.

const LOAD = 0x20
const AND = 0x54
const IF_EQUAL = 0x15
const ANSWER = 0x06
const ALLOW = 0x7fff0000
/** SECCOMP_RET_ERRNO with EPERM. */
const REFUSE = 0x00050001
/** Where struct seccomp_data has them. */
const NUMBER = 0
const ARCH = 4
/** The lower half of the first word that the call was given. The kernel takes no more of it for a kind of socket. */
const FIRST = 16
/** The kernel's ciphers as a socket. */
const AF_ALG = 38
/** The old call for all of sockets, on 32 bits: `1` opens one, and the kind lies in memory, where no filter can look. */
const OPENS = 1
/** io_uring_setup has the same number everywhere. */
const RING = 425
/** A call of the x32 kind has this bit beside its number, and the same architecture as every other of x86-64. */
const NOT_X32 = 0xbfffffff

interface Calls {
  arch: number
  mask?: number
  /** add_key, request_key and keyctl. */
  numbers: readonly number[]
  /** A call that is refused only with this as its first word. */
  sockets: readonly (readonly [number: number, first: number])[]
}
/** With the 32-bit calls that the same processor takes from any program. */
const CALLS: Readonly<Record<string, readonly Calls[]>> = {
  x64: [
    { arch: 0xc000003e, mask: NOT_X32, numbers: [248, 249, 250, RING], sockets: [[41, AF_ALG]] },
    {
      arch: 0x40000003,
      numbers: [286, 287, 288, RING],
      sockets: [
        [359, AF_ALG],
        [102, OPENS],
      ],
    },
  ],
  arm64: [
    { arch: 0xc00000b7, numbers: [217, 218, 219, RING], sockets: [[198, AF_ALG]] },
    { arch: 0x40000028, numbers: [309, 310, 311, RING], sockets: [[281, AF_ALG]] },
  ],
}

const step = (code: number, value: number, yes = 0, no = 0): Buffer => {
  const bytes = Buffer.alloc(8)
  bytes.writeUInt16LE(code, 0)
  bytes.writeUInt8(yes, 2)
  bytes.writeUInt8(no, 3)
  bytes.writeUInt32LE(value, 4)
  return bytes
}

/** Refuses the calls of the keyring, what could use a key by another way, and every call of a kind that isn't known. Null: Score has none for this processor. */
export function noKeysFilter(processor: string = process.arch): Buffer | null {
  const kinds = Object.hasOwn(CALLS, processor) ? CALLS[processor]! : null
  if (!kinds) return null
  const steps = [step(LOAD, ARCH)]
  for (const { arch, mask, numbers, sockets } of kinds) {
    const block = [
      step(LOAD, NUMBER),
      ...(mask === undefined ? [] : [step(AND, mask)]),
      // To the refusal behind everything else and the allowance.
      ...numbers.map((number, at) =>
        step(IF_EQUAL, number, numbers.length - at + 3 * sockets.length),
      ),
      ...sockets.flatMap(([number, first], at) => {
        const behind = 3 * (sockets.length - at - 1)
        return [
          step(IF_EQUAL, number, 0, 2),
          step(LOAD, FIRST),
          step(IF_EQUAL, first, behind + 1, behind),
        ]
      }),
      step(ANSWER, ALLOW),
      step(ANSWER, REFUSE),
    ]
    steps.push(step(IF_EQUAL, arch, 0, block.length), ...block)
  }
  return Buffer.concat([...steps, step(ANSWER, REFUSE)])
}

/** What the kernel tells of keys to whoever looks. */
export const keyFiles = (): string[] =>
  ['/proc/keys', '/proc/key-users'].filter((path) => existsSync(path))
