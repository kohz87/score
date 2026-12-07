import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import {
  THEME_PACKAGE_LIMITS,
  ThemePackageError,
  extraFieldProblem,
  readZipDirectory,
  reviewPackageEntries,
  tooWellCompressed,
  type ZipEntryInfo,
} from '../src/theme-package.ts'
import { cssAssetPaths } from '../src/theme-css-assets.ts'
import { buildZip } from './theme-package-zip.ts'

// EG.4: bugs fixed between 2026-10-18 and 2026-10-25 (H2 #1, I2 #6, C4 cross-check #1, K2 X11) as properties.

const record = (id: number, data: number[]): number[] => [
  id & 0xff,
  id >> 8,
  data.length & 0xff,
  data.length >> 8,
  ...data,
]
const records = fc.array(
  fc.record({
    id: fc.integer({ min: 0, max: 0xffff }).filter((id) => id !== 0x7075),
    data: fc.array(fc.integer({ min: 0, max: 255 }), { maxLength: 12 }),
  }),
  { maxLength: 5 },
)
const entry = (name: string, extra: Partial<ZipEntryInfo> = {}): ZipEntryInfo => ({
  name,
  isDir: name.endsWith('/'),
  flags: 0,
  method: 0,
  crc: 0,
  packed: 10,
  size: 10,
  localOffset: 0,
  dataStart: 0,
  unixMode: null,
  ...extra,
})

describe('H2 #1: a Unicode path extra field renames an entry for some readers, so no package carries one', () => {
  test('records with any other id are ignored', () => {
    fc.assert(
      fc.property(records, (list) => {
        const extra = Uint8Array.from(list.flatMap((r) => record(r.id, r.data)))
        expect(extraFieldProblem(extra)).toBeNull()
      }),
    )
  })

  test('a 0x7075 record is refused wherever it stands among the others', () => {
    fc.assert(
      fc.property(
        records,
        records,
        fc.array(fc.integer({ min: 0, max: 255 })),
        (before, after, data) => {
          const bytes = [
            ...before.flatMap((r) => record(r.id, r.data)),
            ...record(0x7075, data.slice(0, 40)),
            ...after.flatMap((r) => record(r.id, r.data)),
          ]
          expect(extraFieldProblem(Uint8Array.from(bytes))).toBe(
            'a header carries a second, Unicode name for the file',
          )
        },
      ),
    )
  })

  test('a record that runs past the field is malformed, never skipped over', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 0xffff }),
        fc.integer({ min: 1, max: 40 }),
        fc.integer({ min: 0, max: 39 }),
        (id, size, have) => {
          const short = Math.min(have, size - 1)
          const bytes = record(id, new Array<number>(size).fill(7)).slice(0, 4 + short)
          expect(extraFieldProblem(Uint8Array.from(bytes))).toBe(
            'a header has a malformed extra field',
          )
        },
      ),
    )
  })
})

describe('I2 #6: folder entries are judged by the shared rules', () => {
  const KNOWN = ['assets/', 'assets/fonts/', 'assets/img/']

  test('only the three package folders may be listed as folders', () => {
    fc.assert(
      fc.property(
        fc.stringMatching(/^[a-z][a-z0-9._-]{0,12}(\/[a-z][a-z0-9._-]{0,12}){0,2}$/),
        (path) => {
          const name = `${path}/`
          fc.pre(!KNOWN.includes(name))
          const reasons = reviewPackageEntries([entry(name)])
          expect(reasons).toHaveLength(1)
          expect(reasons[0]).toContain('not part of a theme package')
        },
      ),
    )
    expect(reviewPackageEntries(KNOWN.map((name) => entry(name)))).toEqual([])
  })

  test('a folder entry never counts towards the file limit', () => {
    const folders = KNOWN.map((name) => entry(name))
    const files = Array.from({ length: THEME_PACKAGE_LIMITS.files }, (_, i) =>
      entry(`assets/img/p${i}.png`),
    )
    expect(reviewPackageEntries([...folders, ...files])).toEqual([])
  })
})

describe('C4 cross-check #1 and K2 X11: the zip-bomb rule judges real bytes against what was stored', () => {
  const { ratio, ratioFloorBytes } = THEME_PACKAGE_LIMITS

  test('never at or under the floor, whatever the ratio', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: ratioFloorBytes }),
        fc.integer({ min: 0, max: 50 }),
        (n, p) => {
          expect(tooWellCompressed(n, p)).toBe(false)
        },
      ),
    )
  })

  test('over the floor it is exactly "more than ratio times the stored size"', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: ratioFloorBytes + 1, max: 20_000_000 }),
        fc.integer({ min: 0, max: 5_000_000 }),
        (n, p) => {
          expect(tooWellCompressed(n, p)).toBe(n > ratio * Math.max(p, 1))
        },
      ),
    )
  })

  test('a package stored uncompressed (packed = size) is never a bomb', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 30_000_000 }), (n) => {
        expect(tooWellCompressed(n, n)).toBe(false)
      }),
    )
  })
})

describe('I2 #6: asset references are read as CSS, by one function', () => {
  const path = fc
    .tuple(
      fc.constantFrom('fonts', 'img'),
      fc.stringMatching(/^[A-Za-z0-9][A-Za-z0-9_-]{0,20}$/),
      fc.constantFrom('woff2', 'png', 'jpg', 'jpeg', 'webp', 'avif'),
    )
    .map(([dir, name, ext]) => `${dir}/${name}.${ext}`)

  test('plain, quoted and spaced url() forms all name the path', () => {
    fc.assert(
      fc.property(
        path,
        fc.constantFrom(
          (p: string) => `url(asset:${p})`,
          (p: string) => `url("asset:${p}")`,
          (p: string) => `url('asset:${p}')`,
          (p: string) => `URL( asset:${p} )`,
        ),
        (p, wrap) => {
          expect(cssAssetPaths(`a { background: ${wrap(p)}; }`)).toEqual([p])
        },
      ),
    )
  })

  test('a reference inside a comment or a string is not a reference', () => {
    fc.assert(
      fc.property(path, (p) => {
        expect(cssAssetPaths(`/* url(asset:${p}) */ a { content: "url(asset:${p})"; }`)).toEqual([])
      }),
    )
  })

  test('an escaped letter in the function name or the path still counts', () => {
    fc.assert(
      fc.property(path, (p) => {
        const escapedFirst = `\\${p.charCodeAt(0).toString(16)} ${p.slice(1)}`
        expect(cssAssetPaths(`a { b: ur\\6c (asset:${escapedFirst}) }`)).toEqual([p])
      }),
    )
  })

  test('paths outside fonts/ and img/, or with a path that climbs, are not package assets', () => {
    for (const bad of ['../x.png', 'img/../x.png', 'other/x.png', 'img/.hidden.png', 'img/x.exe'])
      expect(cssAssetPaths(`a { b: url(asset:${bad}) }`)).toEqual([])
  })
})

describe('I2 #6: a file marked as a folder is read differently by each reader, so it is refused', () => {
  const file = fc.stringMatching(/^assets\/img\/[a-z]{1,8}\.png$/)

  test('a DOS directory bit or a Unix directory mode on a name without a trailing slash is refused', () => {
    fc.assert(
      fc.property(
        file,
        fc.constantFrom(
          { dosAttributes: 0x10 },
          { unixMode: 0o040755 },
          { unixMode: 0o040700, dosAttributes: 0x10 },
        ),
        (name, mark) => {
          const zip = buildZip([{ name, data: 'x', ...mark }])
          expect(() => readZipDirectory(zip)).toThrow(ThemePackageError)
          expect(() => readZipDirectory(zip)).toThrow(/marked as a folder/)
        },
      ),
    )
  })

  test('an ordinary file, or a real folder entry, is read', () => {
    fc.assert(
      fc.property(file, (name) => {
        expect(
          readZipDirectory(buildZip([{ name, data: 'x', dosAttributes: 0x20 }]))[0]!.isDir,
        ).toBe(false)
        expect(
          readZipDirectory(buildZip([{ name: 'assets/img/', dosAttributes: 0x10 }]))[0]!.isDir,
        ).toBe(true)
      }),
    )
  })
})
