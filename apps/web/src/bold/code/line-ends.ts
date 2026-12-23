import type { Eol } from './tabs-model.ts'

// The editor knows one end of a line. A file with Windows' own gets them back when it is saved, else opening it and changing
// one word would change every line for Git.

export interface Ends {
  text: string
  eol: Eol
}

export function withoutEnds(raw: string): Ends {
  const text = raw.replace(/\r\n?/g, '\n')
  const lines = text.split('\n').length - 1
  const windows = raw.split('\r\n').length - 1
  return { text, eol: lines > 0 && windows * 2 > lines ? '\r\n' : '\n' }
}

export const withEnds = ({ text, eol }: Ends): string =>
  eol === '\n' ? text : text.replaceAll('\n', eol)
