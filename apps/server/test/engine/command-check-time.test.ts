import { expect, test } from 'vitest'
import { checkCommand } from '../../src/domain/engine/command-check/check.ts'

const SIZE = 32_768
/** GitHub's processors are shared and slower: the slowest text took 80 ms there. That it grows no faster than the text is measured below. */
const LIMIT_MS = process.env['CI'] ? 150 : 50
const fill = (piece: string): string => piece.repeat(Math.ceil(SIZE / piece.length)).slice(0, SIZE)

/** Short pieces, repeated to 32 KB: characters, openings that never close, and the beginnings of the patterns. */
const PIECES = [
  ...`a / . - ~ * ? = : ; & | > < ( ) { } ' " \` $ \\ # \n`.split(' '),
  ...[' ', '\t', '\r', '\u001b[', '\u001b]', '\u200d', '\u0000', 'é', 'ｒｍ ', 's_', '-r', '-s'],
  ...'$( ${ $(( <( `$( "$( ${IFS ${IFS} $IFS \'\' "" \\\\ <<a [[ (( a=( $x &> 2>'.split(' '),
  ...['rm ', 'rm -', 'rm -rm ', '-rm ', 'rm rm ', '\nrm ', '\nrm -', '`rm -', 'rm /./', 'rm ;'],
  ...['find ', 'find -', 'find -{delete', 'find -exec /', 'find;', '\nfind ', '-exec rm_ '],
  ...['docker ', 'docker -', 'docker -docker ', 'docker -a b ', 'docker compose -a ', 'docker;'],
  ...['podman -a ', 'hermes -a ', 'hermes -hermes ', 'gateway run ', 'nohup ', 'killall -'],
  ...['sudo ', 'sudo -', 'sudo -$(sudo ', '\nsudo -', 'sudo -ssss_ ', '\nenv a=b ', '`env a=`'],
  ...['npm ', '\nnpm -a ', '$(npm -a ', 'yarn global ', 'pip ', 'git push ', 'git branch '],
  ...['git -C ', 'git branch -d ', 'gh -a ', 'repos/a/', '-x delete ', 'delete from '],
  ...['delete from a\n', 'truncate ', 'chmod ', 'chmod --recursive ', 'chmod +x ', 'chown -'],
  ...['cp ', 'cp .env', 'cp .env ', 'cp ~/.ssh', 'mv a ', 'tee ', 'tee .env.', '> .env.a', '>a'],
  ...['> a/', '.env.', '.env.a', '.env', 'config.yaml', '~/.ssh', '~/.hermes/', '$home/'],
  ...['/etc/', '/home/a/', '/home/', 'sed -i ', 'sed -', 'sed --in-place ', 'perl ', 'perl -i '],
  ...['ruby -', 'xargs ', 'xargs rm', '-d ', '-d"', "-d '", '-d $(', '-d $key ', '-d "$'],
  ...['--data=', 'curl -d ', 'curl ', 'curl | ', '.env|curl -d ', 'curl|', '| sh', '|sh_'],
  ...['echo|tr|', 'openssl base64 ', 'openssl -d|', 'base64 -d ', 'xxd -r ', 'bash <', 'bash < '],
  ...['bash -c ', 'bash <<', 'eval ', 'source $(', '.`', 'rg --pre', 'rg ', 'sort -k', 'man -P'],
  ...['python -', 'node -e', 'env -S ', 'timeout 5 ', 'nice -n ', 'dd ', '\ndd ', 'dd if='],
  ...['dd of=', '> /dev/', ':(){ ', ':(){ :|:& ', 'launchctl ', 'hermes ', 'if ', 'case a in '],
  ...['a)', 'for ', '{ ', 'function ', 'mkfs', '\nmkfs', 'systemctl -', 'init ', 'true;'],
  ...['true && ', '$(a)', '`a`', '"a" ', "'a' ", 'a=b ', 'a=b;', '"rm" ', "sh -c '", 'a\\\n'],
  ...['find . -exec ls ; ', 'find -exec -exec ', 'find -exec find ', 'watch ls ', 'watch '],
  ...['busybox ', 'flock a ', '[[ a && ', '[[ a || (', '[[ (', '[[ a|', '((a)) ', '!(', '>| '],
  ...['git git push ', 'git push -a', 'git clean -d ', 'xargs env ', '| sudo bash '],
  ...['169.254.169.254', 'metadata.google.internal', 'kill `', 'kill $(', 'drop table', 'exec '],
]
const hostile = PIECES.map(fill)
// Everything at once: every pattern gets past its first word.
for (const step of [11, 7, 5, 3])
  hostile.push(fill(PIECES.filter((_, at) => at % step === 0).join(' ')))

/**
 * The work of a run in ms: the processor time of this thread alone. A clock also counts the time other programs had the
 * processor, so on a busy computer these tests failed without any pattern being slow.
 */
function workOf(run: () => unknown): number {
  const from = process.threadCpuUsage()
  run()
  const { user, system } = process.threadCpuUsage(from)
  return (user + system) / 1000
}

/** The least of a few runs: a cold cache or a shared core only makes a run dearer. */
const least = (run: () => unknown, runs: number): number =>
  Math.min(...Array.from({ length: runs }, () => workOf(run)))

/**
 * Whether the whole text takes about four times what its quarter takes; with a square it would be sixteen times. In turn,
 * so that a busy moment meets both alike. More runs only bring both nearer to their true least, so a text that looks slow
 * after seven gets up to `most`: on GitHub's shared processors seven were sometimes too few.
 */
function isLinear(work: (text: string) => unknown, text: string, most = 7): boolean {
  const quarter = text.slice(0, SIZE / 4)
  let short = Infinity
  let long = Infinity
  for (let run = 1; run <= most; run += 1) {
    short = Math.min(
      short,
      workOf(() => work(quarter)),
    )
    long = Math.min(
      long,
      workOf(() => work(text)),
    )
    // Small numbers are noise.
    if (run >= 7 && long < short * 8 + 5) return true
  }
  return false
}

test('32 KB made to be slow takes under 50 ms of work (150 on GitHub), and a common command far less', () => {
  expect(hostile.length).toBeGreaterThanOrEqual(200)
  const times = hostile.map((text) => ({
    text: text.slice(0, 24),
    ms: least(() => checkCommand(text), 3),
  }))
  times.sort((a, b) => b.ms - a.ms)
  const usual = 'git add -A && git commit -m "fix the tests" && git push origin main'
  const common = least(() => checkCommand(usual), 50)
  if (process.env['SCORE_TIMES']) console.log(times.slice(0, 12), { common, texts: times.length })
  expect(times[0]!.ms, `the slowest is ${JSON.stringify(times[0]!.text)}`).toBeLessThan(LIMIT_MS)
  expect(common).toBeLessThan(5)
}, 30_000)

test('four times the text takes about four times the work', () => {
  // The eight slowest shapes.
  const shapes = hostile.map((text) => ({ text, ms: least(() => checkCommand(text), 1) }))
  for (const { text } of shapes.sort((a, b) => b.ms - a.ms).slice(0, 8))
    expect({ text: text.slice(0, 24), linear: isLinear(checkCommand, text, 28) }).toEqual({
      text: text.slice(0, 24),
      linear: true,
    })
}, 30_000)

test('the measure notices a pattern that reads the rest of the text again at every place', () => {
  const slow = /a[^b]*b/g
  const text = 'a'.repeat(SIZE)
  expect(least(() => text.match(slow), 1)).toBeGreaterThan(50)
  expect(isLinear((some) => some.match(slow), text)).toBe(false)
}, 30_000)
