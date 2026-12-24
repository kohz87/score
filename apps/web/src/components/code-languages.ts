import { StreamLanguage, type StreamParser } from '@codemirror/language'
import type { Extension } from '@codemirror/state'
import { tags } from '@lezer/highlight'

// The language of a file, by its name. Each grammar is a file of its own that is loaded when the first such file is opened.

interface CodeLanguage {
  /** As a person says it. */
  name: string
  /** Ends of names, without the dot. */
  ends: readonly string[]
  /** Whole names, in small letters. */
  names?: readonly string[]
  load: () => Promise<Extension>
}

const legacy = async <Mode>(mode: Promise<Mode>, pick: (mode: Mode) => StreamParser<unknown>) =>
  StreamLanguage.define(pick(await mode))
const clike = () => import('@codemirror/legacy-modes/mode/clike')

export const LANGUAGES: readonly CodeLanguage[] = [
  {
    ...{ name: 'Markdown', ends: ['md', 'markdown', 'mdx'] },
    load: async () => (await import('@codemirror/lang-markdown')).markdown(),
  },
  {
    ...{ name: 'JavaScript', ends: ['js', 'mjs', 'cjs', 'jsx'] },
    load: async () => (await import('@codemirror/lang-javascript')).javascript({ jsx: true }),
  },
  {
    ...{ name: 'TypeScript', ends: ['ts', 'mts', 'cts'] },
    load: async () =>
      (await import('@codemirror/lang-javascript')).javascript({ typescript: true }),
  },
  {
    ...{ name: 'TypeScript', ends: ['tsx'] },
    load: async () =>
      (await import('@codemirror/lang-javascript')).javascript({ typescript: true, jsx: true }),
  },
  {
    // The grammar of JavaScript reads it.
    ...{ name: 'JSON', ends: ['json', 'jsonc', 'json5', 'webmanifest'] },
    load: async () => (await import('@codemirror/lang-javascript')).javascript(),
  },
  {
    ...{ name: 'CSS', ends: ['css'] },
    load: async () => (await import('@codemirror/lang-css')).css(),
  },
  {
    ...{ name: 'HTML', ends: ['html', 'htm'] },
    load: async () => (await import('@codemirror/lang-html')).html(),
  },
  {
    ...{ name: 'Python', ends: ['py', 'pyi', 'pyw'] },
    load: async () => (await import('@codemirror/lang-python')).python(),
  },
  {
    ...{ name: 'YAML', ends: ['yaml', 'yml'] },
    load: async () => (await import('@codemirror/lang-yaml')).yaml(),
  },
  {
    ...{ name: 'SQL', ends: ['sql'] },
    load: async () => (await import('@codemirror/lang-sql')).sql(),
  },
  {
    ...{ name: 'Shell', ends: ['sh', 'bash', 'zsh', 'ksh'] },
    names: ['.bashrc', '.bash_profile', '.profile', '.zshrc', '.zprofile'],
    load: () => legacy(import('@codemirror/legacy-modes/mode/shell'), (mode) => mode.shell),
  },
  {
    ...{ name: 'TOML', ends: ['toml'], names: ['pipfile', 'cargo.lock', 'poetry.lock', 'uv.lock'] },
    load: () => legacy(import('@codemirror/legacy-modes/mode/toml'), (mode) => mode.toml),
  },
  {
    ...{ name: 'INI', ends: ['ini', 'cfg', 'conf', 'properties'] },
    names: ['.editorconfig', '.npmrc', '.gitconfig'],
    load: () =>
      legacy(import('@codemirror/legacy-modes/mode/properties'), ({ properties }) => ({
        ...properties,
        languageData: { commentTokens: { line: '#' } },
        // A value is a text here, not a quotation.
        tokenTable: { quote: tags.string, def: tags.propertyName },
      })),
  },
  {
    ...{ name: 'Dockerfile', ends: ['dockerfile'], names: ['dockerfile', 'containerfile'] },
    load: () =>
      legacy(import('@codemirror/legacy-modes/mode/dockerfile'), (mode) => mode.dockerFile),
  },
  {
    ...{ name: 'Go', ends: ['go'] },
    load: () => legacy(import('@codemirror/legacy-modes/mode/go'), (mode) => mode.go),
  },
  {
    ...{ name: 'Rust', ends: ['rs'] },
    load: () => legacy(import('@codemirror/legacy-modes/mode/rust'), (mode) => mode.rust),
  },
  { name: 'Java', ends: ['java'], load: () => legacy(clike(), (mode) => mode.java) },
  { name: 'C', ends: ['c', 'h'], load: () => legacy(clike(), (mode) => mode.c) },
  {
    ...{ name: 'C++', ends: ['cpp', 'cc', 'cxx', 'hpp', 'hh', 'hxx', 'ino'] },
    load: () => legacy(clike(), (mode) => mode.cpp),
  },
  { name: 'C#', ends: ['cs'], load: () => legacy(clike(), (mode) => mode.csharp) },
  { name: 'Kotlin', ends: ['kt', 'kts'], load: () => legacy(clike(), (mode) => mode.kotlin) },
  {
    ...{ name: 'PHP', ends: ['php', 'phtml'] },
    load: () => legacy(import('./php-mode.ts'), (mode) => mode.php),
  },
  {
    ...{ name: 'Ruby', ends: ['rb', 'rake', 'gemspec'], names: ['gemfile', 'rakefile'] },
    load: () => legacy(import('@codemirror/legacy-modes/mode/ruby'), (mode) => mode.ruby),
  },
  {
    ...{ name: 'Swift', ends: ['swift'] },
    load: () => legacy(import('@codemirror/legacy-modes/mode/swift'), (mode) => mode.swift),
  },
  {
    ...{ name: 'Diff', ends: ['diff', 'patch'] },
    load: () => legacy(import('@codemirror/legacy-modes/mode/diff'), (mode) => mode.diff),
  },
  {
    ...{ name: 'XML', ends: ['xml', 'svg', 'xsd', 'xsl', 'xslt', 'plist', 'csproj', 'props'] },
    load: () => legacy(import('@codemirror/legacy-modes/mode/xml'), (mode) => mode.xml),
  },
]

/** Null: plain text. */
export function languageOf(path: string): CodeLanguage | null {
  const name = path.slice(path.lastIndexOf('/') + 1).toLowerCase()
  const end = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1) : ''
  return (
    LANGUAGES.find(({ names }) => names?.includes(name)) ??
    // `Dockerfile.dev`
    LANGUAGES.find(({ names }) =>
      names?.some((one) => /file$/.test(one) && name.startsWith(`${one}.`)),
    ) ?? // prettier-ignore
    LANGUAGES.find(({ ends }) => ends.includes(end)) ??
    null
  )
}
