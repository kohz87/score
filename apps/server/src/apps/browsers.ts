import type { AppScripts } from '@score/contract'
import type { FastifyRequest } from 'fastify'

/**
 * The major versions of Chromium in which `e2e/v2-app-reach.spec.ts` and `e2e/v2-app-walls.spec.ts` have passed (U3-1d). In
 * another one an app is a still page: the walls rest on `Connection-Allowlist`, which not every browser knows, and a new
 * version can bring a new way out. For a new version, add it here and run both; it stays only when they pass.
 */
export const TESTED_CHROMIUM: readonly number[] = [153]

/** What Chromium adds to the list so that nobody relies on its form: `Not_A Brand`, `Not;A=Brand`. */
const FILLER = /^\W*Not[\W_]A[\W_]Brand$/
const NAMES = /^(?:Chromium|Google Chrome|Microsoft Edge|HeadlessChrome)$/
const ONE = /\s*"((?:[^"\\]|\\.)*)";v="(\d{1,4})(?:\.\d+)*"\s*(?:,|$)/y

/**
 * The Chromium version of Chrome, Edge or Chromium itself; null for any other browser, also one built on Chromium, and when
 * nothing is said. Pages can't set this header, and browsers send it only where they send `Sec-Fetch-Dest`.
 */
export function chromiumOf(header: string | string[] | undefined): number | null {
  if (typeof header !== 'string') return null
  let version: number | null = null
  ONE.lastIndex = 0
  for (let at = 0; at < header.length; at = ONE.lastIndex) {
    const found = ONE.exec(header)
    if (!found) return null
    const [, name, major] = found as unknown as [string, string, string]
    if (name === 'Chromium') {
      if (version !== null) return null
      version = Number(major)
    } else if (!NAMES.test(name) && !FILLER.test(name)) return null
  }
  return version
}

/** Whether apps run their scripts in the browser that asks, and if not, what a page can say about it. */
export function scriptsIn(headers: FastifyRequest['headers']): AppScripts {
  const version = chromiumOf(headers['sec-ch-ua'])
  if (version !== null && TESTED_CHROMIUM.includes(version)) return { run: true }
  const tested = Math.max(...TESTED_CHROMIUM)
  const reason = version === null ? 'other' : version > tested ? 'newer' : 'older'
  return { run: false, reason, tested }
}
