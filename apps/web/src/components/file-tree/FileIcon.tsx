import type { ReactNode } from 'react'
import type { TreeItem } from './tree-model.ts'

type Look = 'folder' | 'page' | 'text' | 'code' | 'picture' | 'table' | 'pdf' | 'other'

const LOOKS: Record<string, Look> = {
  ...{ html: 'page', htm: 'page' },
  ...{ md: 'text', markdown: 'text', txt: 'text', log: 'text', rst: 'text' },
  ...{ png: 'picture', jpg: 'picture', jpeg: 'picture', gif: 'picture', webp: 'picture' },
  ...{ svg: 'picture', csv: 'table', tsv: 'table', xlsx: 'table', pdf: 'pdf' },
  ...{ ts: 'code', tsx: 'code', js: 'code', mjs: 'code', jsx: 'code', py: 'code', css: 'code' },
  ...{ json: 'code', yaml: 'code', yml: 'code', toml: 'code', sh: 'code', sql: 'code' },
  ...{ go: 'code', rs: 'code', java: 'code', rb: 'code', c: 'code', h: 'code', cpp: 'code' },
}

/** What a file is drawn as, told by its name alone. */
export function fileLook(name: string, kind: TreeItem['kind']): Look {
  if (kind === 'folder') return 'folder'
  const ending = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? ''
  return Object.hasOwn(LOOKS, ending) ? LOOKS[ending]! : 'other'
}

const sheet = <path d="M5 2.75h6.5L15 6.25v11H5zM11.25 3v3.5h3.5" />
const SHAPES: Record<Look, ReactNode> = {
  folder: <path d="M2.75 5h5l1.5 2h8v8.75H2.75z" />,
  page: (
    <>
      <path d="M2.75 4h14.5v12H2.75zM2.75 7.25h14.5" />
      <path d="M5 5.65h.01M7 5.65h.01" strokeLinecap="round" />
    </>
  ),
  text: (
    <>
      {sheet}
      <path d="M7.5 9.5h5M7.5 12h5M7.5 14.5h3" />
    </>
  ),
  code: <path d="M7 5.5 2.75 10 7 14.5M13 5.5 17.25 10 13 14.5" />,
  picture: (
    <>
      <path d="M2.75 4h14.5v12H2.75zM3 14l4-4 3 3 2.5-2.5L17 15" />
      <circle cx="13" cy="7.25" r="1" />
    </>
  ),
  table: <path d="M2.75 4h14.5v12H2.75zM2.75 8h14.5M2.75 12h14.5M8 4v12" />,
  pdf: (
    <>
      {sheet}
      <path d="M7.5 12.5h5v2.25h-5z" fill="currentColor" />
    </>
  ),
  other: sheet,
}

/** The icon of a folder or a file by its kind; the name beside it says the rest. */
export function FileIcon({ name, kind }: { name: string; kind: TreeItem['kind'] }) {
  const look = fileLook(name, kind)
  return (
    <svg
      className="file-icon"
      data-look={look}
      viewBox="0 0 20 20"
      width="20"
      height="20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {SHAPES[look]}
    </svg>
  )
}
