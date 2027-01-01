import { createPrivateKey, X509Certificate } from 'node:crypto'
import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { hostKind } from './settings.ts'

// Each address has a listener of its own with its own certificate, so the address of the socket chooses it: a browser names no
// server when its address line has a number (no SNI).

export interface DoorCertificate {
  cert: Buffer
  key: Buffer
  /** When it runs out. */
  until: number
  /** Other than before: the files are new. */
  signature: string
}

/** Where the launcher puts them: `scripts/score door home` and `scripts/score tailscale`. */
export function certificateFiles(home: string, host: string): { cert: string; key: string } {
  const base =
    hostKind(host) === 'tailscale'
      ? join(home, 'tls', 'tailscale', host)
      : join(home, 'tls', 'door', host.replaceAll(':', '-'))
  return { cert: `${base}.crt`, key: `${base}.key` }
}

const commandFor = (host: string): string =>
  hostKind(host) === 'tailscale'
    ? 'scripts/score door tailscale'
    : `scripts/score door home ${host}`

/** The certificate for this host, `known` when its files didn't change, or why there is none to use. */
export function readCertificate(
  home: string,
  host: string,
  now: number,
  known?: DoorCertificate,
): DoorCertificate | { problem: string } {
  const files = certificateFiles(home, host)
  const again = `Run: ${commandFor(host)}`
  let found: DoorCertificate
  try {
    const signature = [files.cert, files.key]
      .map((path) => statSync(path))
      .map(({ mtimeMs, size, ino }) => `${mtimeMs}:${size}:${ino}`)
      .join('|')
    if (known?.signature === signature) found = known
    else {
      const [cert, key] = [readFileSync(files.cert), readFileSync(files.key)]
      const read = new X509Certificate(cert)
      const names = hostKind(host) === 'tailscale' ? read.checkHost(host) : read.checkIP(host)
      if (!names || !read.checkPrivateKey(createPrivateKey(key)))
        return { problem: `its certificate is for something else. ${again}` }
      found = { cert, key, signature, until: Date.parse(read.validTo) }
    }
  } catch (error) {
    const missing = (error as NodeJS.ErrnoException).code === 'ENOENT'
    return {
      problem: `${missing ? 'it has no certificate yet' : 'its certificate can’t be read'}. ${again}`,
    }
  }
  return now < found.until ? found : { problem: `its certificate has run out. ${again}` }
}

const SOON_MS = 14 * 24 * 60 * 60 * 1000

/** A word in time, for nobody looks at a certificate that works. */
export function endsSoon(host: string, { until }: DoorCertificate, now: number): string {
  if (until - now > SOON_MS) return ''
  const day = new Date(until).toISOString().slice(0, 10)
  return `. Its certificate ${now < until ? 'runs' : 'ran'} out on ${day}: ${commandFor(host)}`
}
