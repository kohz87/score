import { readFileSync, writeFileSync } from 'node:fs'
import { shownText } from '../../../src/phone/api/note-text.ts'
import { parseNote } from '../../../src/knowledge/note.ts'

// Writes `text` and `pictures` of odd-notes.json anew from its `raw`: node --experimental-transform-types <this file>. Look at what
// changed: the app's tests read the same file, so a phone of before may see something else.
const place = new URL('odd-notes.json', import.meta.url)
const { about, notes } = JSON.parse(readFileSync(place, 'utf8')) as {
  about: string
  notes: { name: string; raw: string }[]
}
const all = notes.map(({ name, raw }) => {
  const { text, images } = shownText(parseNote(raw).body)
  const pictures = images.map(({ at, alt, type, bytes }, n) => ({ at, n, alt, type, bytes }))
  return { name, raw, text, pictures }
})
writeFileSync(place, JSON.stringify({ about, notes: all }, null, 2) + '\n')
