import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'

/** The page of app-frame-trial.tsx, built as Score itself is, in a folder of its own. Vite belongs to apps/web. */
export async function buildAppFrame(): Promise<string> {
  const web = resolve('apps/web')
  const outDir = mkdtempSync(join(tmpdir(), 'score-app-frame-'))
  const vite = (await import(
    pathToFileURL(createRequire(join(web, 'package.json')).resolve('vite')).href
  )) as { build(config: object): Promise<unknown> }
  await vite.build({
    ...{ configFile: false, root: web, publicDir: false, logLevel: 'error' },
    build: {
      ...{ outDir, emptyOutDir: false, minify: false, cssCodeSplit: false },
      rollupOptions: {
        input: join(web, 'src/bold/apps/app-frame-trial.tsx'),
        output: { entryFileNames: 'trial.js', assetFileNames: '[name][extname]' },
      },
    },
  })
  writeFileSync(
    join(outDir, 'index.html'),
    '<!doctype html><link rel="stylesheet" href="/style.css"><div id="root"></div><script type="module" src="/trial.js"></script>',
  )
  return outDir
}
