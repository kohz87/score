import { performance } from 'node:perf_hooks'
import { expect, test } from 'vitest'
import { checkCommand } from '../../src/domain/engine/command-check/check.ts'

const SIZE = 32_768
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

/** The least of a few runs: other work on the computer only makes a run longer. */
function least(command: string, runs: number): number {
  let best = Infinity
  for (let run = 0; run < runs; run += 1) {
    const from = performance.now()
    checkCommand(command)
    best = Math.min(best, performance.now() - from)
  }
  return best
}

test('32 KB made to be slow takes under 50 ms, and a common command far less', () => {
  expect(hostile.length).toBeGreaterThanOrEqual(200)
  const times = hostile.map((text) => ({ text: text.slice(0, 24), ms: least(text, 3) }))
  times.sort((a, b) => b.ms - a.ms)
  const common = least('git add -A && git commit -m "fix the tests" && git push origin main', 50)
  if (process.env['SCORE_TIMES']) console.log(times.slice(0, 12), { common, texts: times.length })
  expect(times[0]!.ms, `the slowest is ${JSON.stringify(times[0]!.text)}`).toBeLessThan(50)
  expect(common).toBeLessThan(5)
}, 30_000)

test('twice the text takes about twice the time', () => {
  // The eight slowest shapes: with a square, twice the text would take four times as long. Small numbers are noise.
  const shapes = hostile.map((text) => ({ text, ms: least(text, 1) }))
  for (const { text } of shapes.sort((a, b) => b.ms - a.ms).slice(0, 8)) {
    const half = least(text.slice(0, SIZE / 2), 5)
    const whole = least(text, 5)
    expect({ text: text.slice(0, 24), linear: whole < half * 3 + 5 }).toEqual({
      text: text.slice(0, 24),
      linear: true,
    })
  }
}, 30_000)
