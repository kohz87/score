/** Endings that make a word in code letters the name of a file, not a call or an address (`console.log`, `example.com`). */
const FILE_ENDING =
  /\.(?:html?|md|markdown|txt|csv|tsv|jsonl?|ya?ml|toml|ini|cfg|xml|svg|png|jpe?g|gif|webp|pdf|[cm]?[jt]s|[jt]sx|css|scss|py|rb|go|rs|java|kt|c|h|cpp|hpp|cs|php|sh|sql|ipynb|docx|xlsx|pptx|diff|patch)$/i
const PATH = /^[\p{L}\p{N}_.@+~()[\]/-]+$/u
/** Libraries that are called like a file. */
const LIBRARY = /^(?:node|next|vue|nuxt|react|express|three|d3|chart|discord)\.js$/i

/**
 * The path that a text names, or null when it is no file's name. A line number behind it (`api/events.py:6`) is no part of
 * the path. `sure`: the place says that it is a file (what a step read or wrote), so any ending will do.
 */
export function namedFile(text: string, sure = false): string | null {
  const path = text.trim().replace(/:\d+(?:[:-]\d+)?$/, '')
  if (!PATH.test(path) || path.endsWith('/')) return null
  if (path.split('/').some((part) => part === '..')) return null
  if (!sure && (!FILE_ENDING.test(path) || LIBRARY.test(path))) return null
  return path.replace(/^(?:\.\/)+/, '') || null
}
