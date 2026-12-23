const SOURCE_KEY = 'score.knowledge.source'
const MODE_KEY = 'score.knowledge.mode'

export type NoteMode = 'edit' | 'split' | 'read'

function read(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    // Storage can be blocked; the defaults below apply.
    return null
  }
}

function write(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, value)
  } catch {
    // Not remembered; nothing else depends on it.
  }
}

/** Whether this device last used Source (plain Markdown) instead of the live editor. */
export const readSource = (): boolean => read(SOURCE_KEY) === '1'
export const writeSource = (source: boolean): void => write(SOURCE_KEY, source ? '1' : null)

/** Edit, Split or Read as last chosen on this device; Split until someone chooses. */
export function readMode(): NoteMode {
  const saved = read(MODE_KEY)
  return saved === 'edit' || saved === 'read' ? saved : 'split'
}
export const writeMode = (mode: NoteMode): void => write(MODE_KEY, mode)

/** Split needs room for two columns; without it the note is edited in one. */
export const shownMode = (mode: NoteMode, roomForSplit: boolean): NoteMode =>
  mode === 'split' && !roomForSplit ? 'edit' : mode
