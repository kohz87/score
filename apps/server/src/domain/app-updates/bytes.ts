/** What isn't exactly as it has to be: not signed by the owner, or nothing that Score would read. */
export class Unclear extends Error {
  override readonly name = 'Unclear'
}
export function unclear(what: string): never {
  throw new Unclear(what)
}

/** Reads numbers and lengths of a file that anybody may have made. It never reads past its end, and `end` refuses what is left over. */
export class Bytes {
  #at = 0
  readonly #all: Buffer
  constructor(all: Buffer) {
    this.#all = all
  }
  get left(): number {
    return this.#all.length - this.#at
  }
  take(length: number): Buffer {
    if (length > this.left) unclear('It ends too early')
    return this.#all.subarray(this.#at, (this.#at += length))
  }
  u16 = (): number => this.take(2).readUInt16LE()
  u32 = (): number => this.take(4).readUInt32LE()
  u64(): number {
    const value = this.take(8).readBigUInt64LE()
    return value > BigInt(Number.MAX_SAFE_INTEGER)
      ? unclear('A length is too large')
      : Number(value)
  }
  /** A piece with its length in front. */
  piece = (): Buffer => this.take(this.u32())
  /** The one piece of a list that must have one. */
  only(): Buffer {
    const list = new Bytes(this.piece())
    const one = list.piece()
    list.end()
    return one
  }
  end(): void {
    if (this.left > 0) unclear('Something is left over')
  }
}
