// Codex reports no event for a tool call that it refuses (tried with apply_patch in 0.170.0): only its log on stderr has a line,
// and what the tool said goes to the model. So the log is read while Codex runs (RT.R3-30).

const LINE_MAX = 4096
const ROUTER = /\bcodex_core::tools::router: (?:error=)?["']?(.*)/
/** A search or a page that failed. By its first words: what follows can quote what a page wanted. */
const OF_THE_WEB =
  /^(?:(?:unsupported call|tool call error|toolcall): ?)?(?:web|search_query|open_page|find_in_page|search)\b|^(?:unsupported call: ?)?web_(?:search|run|fetch)/i

/** Whether a line says that a tool other than the web was called. One that names no tool counts as another tool. */
export function otherToolIn(line: string): boolean {
  const said = ROUTER.exec(line)?.[1]
  return said !== undefined && !OF_THE_WEB.test(said)
}

/** Reads a log that comes in pieces; `onOther` is told once. */
export class LogWatch {
  #line = ''
  #told = false

  constructor(private readonly onOther: () => void) {}

  push(piece: string): void {
    const [first, ...rest] = piece.split('\n')
    this.#add(first!)
    for (const line of rest) {
      this.#look()
      this.#line = ''
      this.#add(line)
    }
  }

  /** The program is gone: a last line may have no end. */
  end(): void {
    this.#look()
  }

  #add(text: string): void {
    this.#line = (this.#line + text).slice(0, LINE_MAX)
  }

  #look(): void {
    if (this.#told || !otherToolIn(this.#line)) return
    this.#told = true
    this.onOther()
  }
}
