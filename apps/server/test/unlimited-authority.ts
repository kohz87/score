import { execFileSync } from 'node:child_process'
import { join } from 'node:path'

/** An authority as `scripts/score tls` made them before decision 280: it may sign for every website. `dir` is the tls folder. */
export function unlimited(dir: string, extra: string[] = []): void {
  execFileSync(
    'openssl',
    [
      ...['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes'],
      ...['-days', '30', '-subj', '/CN=Score local CA (old)'],
      ...['-addext', 'basicConstraints=critical,CA:TRUE', ...extra],
      ...['-keyout', join(dir, 'ca.key'), '-out', join(dir, 'ca.crt')],
    ],
    { stdio: 'ignore' },
  )
}
