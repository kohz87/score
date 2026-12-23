import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { extname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { Page } from '@playwright/test'

// Score with the two routes of the apps, which RT.U3-8 will put into App.tsx: until then this build has them. Everything
// else, also what the page is sent with, is the running server's.

const ROUTES = `{ path: 'apps', Component: AppsPage }, { path: 'apps/:appId', Component: AppsPage },`
const BEFORE = `{ path: 'boards', Component: BoardsPage },`

export async function buildWithApps(): Promise<string> {
  const web = resolve('apps/web')
  const outDir = mkdtempSync(join(tmpdir(), 'score-with-apps-'))
  const vite = (await import(
    pathToFileURL(createRequire(join(web, 'package.json')).resolve('vite')).href
  )) as { build(config: object): Promise<unknown> }
  await vite.build({
    ...{ configFile: join(web, 'vite.config.ts'), root: web, logLevel: 'error' },
    build: { outDir, emptyOutDir: false },
    plugins: [
      {
        ...{ name: 'routes-of-the-apps', enforce: 'pre' },
        transform(code: string, id: string) {
          if (!id.endsWith('/src/App.tsx')) return undefined
          if (code.includes('AppsPage')) return undefined
          if (!code.includes(BEFORE)) throw new Error('App.tsx has no route of the boards')
          const added = code.replace(BEFORE, `${ROUTES} ${BEFORE}`)
          return `import { AppsPage } from './bold/apps/AppsPage.tsx'\n${added}`
        },
      },
    ],
  })
  return outDir
}

const TYPES: Record<string, string> = {
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
}

/** The pages of the shell come from this build, with the headers the server gives them. */
export async function serveBuild(page: Page, outDir: string) {
  await page.route(
    (url) => /^\/(b(\/|$)|assets\/)/.test(url.pathname),
    async (route) => {
      const { pathname } = new URL(route.request().url())
      if (!pathname.startsWith('/assets/')) {
        const response = await route.fetch()
        return route.fulfill({ response, body: readFileSync(join(outDir, 'index.html'), 'utf8') })
      }
      const file = join(outDir, pathname)
      if (!existsSync(file)) return route.continue()
      return route.fulfill({
        contentType: TYPES[extname(file)] ?? 'application/octet-stream',
        body: readFileSync(file),
      })
    },
  )
}

export const dropBuild = (outDir: string) => rmSync(outDir, { recursive: true, force: true })
