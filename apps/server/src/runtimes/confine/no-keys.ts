import { existsSync } from 'node:fs'

// The kernel's keyring isn't in any namespace: without this a program in a box can read and use the keys of the person's session (AB-8).
// The filter is what `bwrap --seccomp` takes: the kernel's own small programs (struct sock_filter), for this one purpose.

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
/** A call of the x32 kind has this bit beside its number, and the same architecture as every other of x86-64. */
const NOT_X32 = 0xbfffffff

interface Calls {
  arch: number
  mask?: number
  /** add_key, request_key and keyctl. */
  numbers: readonly number[]
}
/** With the 32-bit calls that the same processor takes from any program. */
const CALLS: Readonly<Record<string, readonly Calls[]>> = {
  x64: [
    { arch: 0xc000003e, mask: NOT_X32, numbers: [248, 249, 250] },
    { arch: 0x40000003, numbers: [286, 287, 288] },
  ],
  arm64: [
    { arch: 0xc00000b7, numbers: [217, 218, 219] },
    { arch: 0x40000028, numbers: [309, 310, 311] },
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

/** Refuses the calls of the keyring, and every call of a kind that isn't known. Null: Score has none for this processor. */
export function noKeysFilter(processor: string = process.arch): Buffer | null {
  const kinds = Object.hasOwn(CALLS, processor) ? CALLS[processor]! : null
  if (!kinds) return null
  const steps = [step(LOAD, ARCH)]
  for (const { arch, mask, numbers } of kinds) {
    const block = [
      step(LOAD, NUMBER),
      ...(mask === undefined ? [] : [step(AND, mask)]),
      // To the refusal behind the last comparison and the allowance.
      ...numbers.map((number, at) => step(IF_EQUAL, number, numbers.length - at)),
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
