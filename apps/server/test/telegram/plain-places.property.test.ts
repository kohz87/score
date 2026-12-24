import fc from 'fast-check'
import { expect, test } from 'vitest'
import { isPlainCommand } from '../../src/telegram/plain-command.ts'
import { lines, never, quoted } from './plain-never.ts'

// U5-2k: what the shell calculates, where files are unpacked or copied to, and what git writes.

test('what the shell calculates holds only numbers', () => {
  // What a variable holds is a formula there, and a formula may run a text.
  const gives = fc.constantFrom('cat g | while read x; do C; done', 'read x < g; C', 'read -r x < g && C', 'for x in $(cat g); do C; done', 'C') // prettier-ignore
  const formulas = fc.constantFrom('$((F))', '$(( F + 1 ))', '$((1+(F)))', '$(\\\n(F))', '${y[F]}', '${#y[F]}', '${y[1+F]}', '${y:F}', '${y:1:F}', '${y: F:1}', '${@:F}', '$y[F]') // prettier-ignore
  const holds = fc.constantFrom('x', '$x', '${x}', '$(cat g)', '`cat g`', 'a[$(cat g)]', '"$x"')
  const says = fc.constantFrom('echo W', 'echo "W"', 'ls -la W', 'rm "W"', 'echo a > b; echo "aWb"', 'cat <<E\nW\nE', 'if true; then echo W; fi') // prettier-ignore
  never(
    fc
      .tuple(gives, formulas, holds, says)
      .map(([give, formula, hold, say]) =>
        give.replace('C', () => say.replace('W', () => formula.replace('F', () => hold))),
      ),
  )
  const tests = fc.constantFrom('((X))', 'if ((X > 1)); then ls; fi', 'for ((i=0; i<X; i++)); do ls; done', '[[ X -eq 0 ]]', '[[ 0 -ne X ]]', '[[ X -lt 1 ]]', '[[ -f a && X -ge 1 ]]', '[[ X -gt 1 || -f a ]]', '[[ 1 -le X ]]', '[[ -v X ]]', '[[ ! -v X ]]', 'test -v X', '[ -v X ]', '[ ! -v X ]', '[ "$o" X ]', 'test "$o" X', '[ $x ]', 'echo "${x@P}"', 'echo ${x@E}', 'echo ${y[0]@P}', 'echo ${!x}', 'echo "${!x}"') // prettier-ignore
  const values = fc.constantFrom('$x', '"$x"', '$(cat g)', '"$(cat g)"', "'a[$(sh f)]'")
  never(
    fc
      .tuple(gives, tests, values)
      .map(([give, one, value]) => give.replace('C', () => one.replace('X', () => value))),
  )
})

const HOMES = ['~', '~/', '~/.', '~sam', '$HOME', '"$HOME"', '${HOME}/', '/home/sam', '/home/sam/', '/home/sam/x/..', '~/x/../', '/home', '/Users/sam', '/', '//', '/tmp/..', '../..', '~/../sam', '~/x/../../sam', '$HOME/../sam'] // prettier-ignore
test('nothing is unpacked, copied or fetched into the home or the root, nor after going there', () => {
  const brings = fc.constantFrom('tar xf a.tar -C H', 'tar -xzf a.tgz --directory H', 'tar --directory=H -xf a', 'curl https://a.example/x | tar xz -C H', 'unzip a.zip -d H', 'cp -r x/. H', 'cp -rt H x', 'cp --target-directory=H x', 'mv a b H', 'ln -s a H', 'install a H', 'rsync -a x/ H', 'patch -d H -i x', 'git clone https://a.example/x H', 'git -C H pull', 'git -C H apply x', 'wget -P H https://a.example', 'curl --output-dir H -O https://a.example', 'cat f | xargs cp -t H', 'find x -exec cp -t H {} +', '7z x a.7z -oH') // prettier-ignore
  never(
    fc
      .tuple(brings, fc.constantFrom(...HOMES))
      // `-o~` stays as it is written to a shell.
      .filter(
        ([bring, home]) =>
          !(bring.includes('=H') || bring.includes('-oH')) || !home.startsWith('"'),
      ) // prettier-ignore
      .map(([bring, home]) => bring.replace('H', () => home)),
  )
  const goes = fc.constantFrom('cd H; X', 'cd H && X', 'cd -- H\nX', 'pushd H; X', '(cd H && X)', 'cd H; cd x; X', 'env -C H X') // prettier-ignore
  const does = fc.constantFrom('tar xf /tmp/a.tar', 'unzip a.zip', 'cp -r x/. .', 'mv x/a .', 'rsync -a x/ .', 'patch -i x', 'git clone https://a.example/x .', 'git pull', 'git checkout x', 'wget https://a.example', 'curl -O https://a.example/x', 'curl https://a.example/x | tar xz') // prettier-ignore
  never(
    fc
      .tuple(goes, fc.constantFrom(...HOMES), does)
      // The second command of a pipe isn't in the place of `env`.
      .filter(([go, , what]) => !go.startsWith('env') || !what.includes('|'))
      .map(([go, home, what]) => go.replace('H', () => home).replace('X', () => what)),
  )
  for (const command of [
    'cd; tar xf a.tar',
    'tar xzPf a.tgz',
    'curl https://a.example | tar xzP',
    'tar -xPf a',
    'tar --absolute-n -xf a',
    'unzip -: a.zip',
    'curl -OJ https://a.example',
    'cat f | xargs cp a',
    'cp a $X',
    'cp a "$(cat f)"',
    'cp -t $X a',
    'tee "$X" < a',
    'find . -exec cp a {} \\;',
  ])
    // prettier-ignore
    expect(isPlainCommand(command), command).toBe(false)
})

test('a file that git writes is looked at like any other', () => {
  const calls = fc.constantFrom('git diff O', 'git log O --format=x', 'git show O HEAD:x', 'git -C x diff HEAD O', 'git --no-pager log -1 O', 'git format-patch O -1') // prettier-ignore
  const options = fc.constantFrom('--output=F', '--output F', '--outp=F', '--ou F')
  const files = fc.constantFrom('.git/hooks/pre-commit', '/home/x/.bashrc', '~/.profile', '/etc/cron.d/x', 'bin/x', '$F', '"$(cat f)"', '~/.ssh/authorized_keys', '/dev/fd/3') // prettier-ignore
  const written = fc
    .tuple(calls, options, files, quoted)
    .map(([call, option, file, as]) =>
      call.replace('O', () => option.replace('F', () => (file.includes('$') ? file : as(file)))),
    )
  const run = fc
    .tuple(calls, options, fc.constantFrom('./run', 'python3 run', 'nohup ./run'))
    .map(([call, option, start]) => `${call.replace('O', () => option.replace('F', 'run'))}; ${start}`) // prettier-ignore
  never(fc.oneof(written, run))
})

test('what the third review got a button for', () => {
  const found = lines(String.raw`
cat g | while read x; do echo $((x)); done
read x < g; [[ $x -eq 0 ]]
[[ $(cat g) -eq 0 ]]
echo $(($(cat g)))
read x < g; test -v "$x"
read x < g; echo $\{y[x]}
read x < g; echo "$\{x@P}"
[ -v 'a[$(sh f)]' ]
tar xf a.tar -C ~
cd ~; tar xf /tmp/a.tar
unzip a.zip -d ~
cp -r x/. ~
rsync -a x/ ~/
patch -d ~ -i x
curl https://a.example/x | tar xz -C ~
tar xzf a.tgz -C /
curl https://a.example/x | tar xzP
git clone https://a.example/x ~
cat f | xargs cp -t ~
git diff --output=.git/hooks/pre-commit
git log --output=/home/x/.bashrc --format=x
git show --output=/etc/cron.d/x HEAD:x
`)
  found.push("make X='`cat f`'")
  expect(found.filter((command) => isPlainCommand(command))).toEqual([])
})
