import type { Word } from '../domain/engine/command-check/words.ts'

// The programs that `plain-command.ts` knows (RT.U5-2, 5): those that never get a button, and the few that are known to start
// nothing. A program on none of the lists may be started by its name, with words that say what they are.

const set = (words: string): ReadonlySet<string> => new Set(words.trim().split(/\s+/))

/** They take other rights. Looked for in every text, also inside what another program is given. */
export const RIGHTS = set(
  `sudo sudoedit sudo-rs doas doasedit su pkexec run0 systemd-run machinectl runuser setpriv gosu su-exec dzdo sudoreplay visudo`,
)
/** Words of the shell itself that give others another meaning, run a text, or set a variable that may be the shell's own. */
export const BUILTINS = set(`
  source eval trap alias unalias export declare typeset readonly local set enable hash complete function
  mapfile readarray getopts select let unset vared shopt setopt bind zmodload autoload emulate fc
`)
/** They start others where nobody sees it: later, elsewhere, as somebody else, or from a text or a file. */
export const STARTS_OTHERS = set(`
  please super calife ksu newgrp sg login capsh runcon nsenter unshare chroot pivot_root bwrap firejail fakeroot proot
  at batch crontab anacron fcrontab incrontab systemctl service loginctl busctl dbus-send gdbus qdbus start-stop-daemon
  daemonize daemon run-parts run-one run-this-one initctl launchctl
  ssh scp sftp sshpass autossh mosh rsh rlogin rexec telnet pssh ansible ansible-playbook salt fab nc ncat netcat socat ftp lftp
  docker podman nerdctl buildah ctr crictl kubectl oc helm lxc lxc-attach incus vagrant virsh qemu flatpak flatpak-spawn snap
  distrobox toolbox
  sh bash zsh ksh mksh dash ash fish csh tcsh rbash osh yash elvish xonsh nu pwsh powershell
  tmux screen dtach abduco script expect unbuffer parallel sem rush strace ltrace gdb lldb valgrind perf rr catchsegv
  chpst softlimit setuidgid envuidgid envdir setlock s6-setuidgid cgexec prlimit numactl cpulimit setarch linux32 linux64
  choom uclampset ld.so ld-linux.so.2 ld-linux-x86-64.so.2 ld-linux-aarch64.so.1 nsrun pipexec dbus-run-session xvfb-run
  gnome-terminal konsole xterm xdg-open open entr watchexec nodemon inotifywait fzf hyperfine
  awk gawk mawk nawk sed gsed ed ex vi vim nvim view emacs emacsclient nano less more most pg split csplit m4 dc bc
  npx bunx pnpx uvx pipx dlx corepack
  cross-env env-cmd dotenv dotenvx direnv doppler op aws-vault chamber concurrently npm-run-all foreman honcho overmind hivemind
  nix nix-shell guix mise rtx asdf rbenv pyenv nodenv conda mamba micromamba pipenv hatch rye pdm logrotate gcc-wrapper
  openssl uudecode gpg uncompress
`)
/** They run a text from what is piped into them, unless a file comes first. */
export const INTERPRETER =
  /^(?:py|pypy\d*|python[\d.]*|node|nodejs|perl[\d.]*|ruby[\d.]*|php[\d.]*|lua[\d.]*|luajit|tclsh[\d.]*|wish|bun|deno|tsx|ts-node|rscript|r|julia|ghci?|irb|osascript|guile|racket|clojure|groovy|scala|jshell)$/
export const DATABASE = /^(?:sqlite3?|psql|mysql|mariadb|duckdb|sqlcmd|sqlplus|mongosh?|redis-cli)$/
/** What it says was something else before: nobody reads it in the text. */
const DECODES = set('base64 base32 basenc xxd od hexdump rev tr iconv recode uuencode')

/** Also jq has words for that. */
export const decodes = (name: string, args: readonly string[]): boolean =>
  DECODES.has(name) || (name === 'jq' && args.some((arg) => /@base\d+d|\bimplode\b|\\u/.test(arg)))

/** They only read. */
const READS = set(`
  cat ls grep egrep fgrep head tail wc diff cmp comm stat file du df basename dirname realpath readlink echo printf test [ [[
  true false cut paste md5sum sha1sum sha224sum sha256sum sha384sum sha512sum cksum seq date sleep ps id whoami uname
  hostname which type pwd zcat jq tac nl column fold
`)
/** They change files, and start nothing whatever they are given. */
const CHANGES = set(
  'rm rmdir mkdir cp mv ln touch chmod chown chgrp tee uniq tree gzip gunzip truncate shred read',
)
const SHELLS_OWN = set(
  'cd pushd popd exit return break continue shift wait kill pkill killall : jobs umask',
)
/** Any word is a file or a text to them: a name that the shell finds, a variable, what another one says. */
export const takesAnything = (name: string): boolean =>
  READS.has(name) || CHANGES.has(name) || SHELLS_OWN.has(name)
export const onlyReads = (name: string): boolean => READS.has(name)
/** They start nothing from a file that was just written. */
const INERT = set('curl wget tar unzip zip xz bzip2 find git sort')
export const startsNothing = (name: string): boolean =>
  takesAnything(name) || INERT.has(name) || DECODES.has(name)
/** All that `xargs` may start: the words come from what nobody sees. */
export const AFTER_XARGS = set(`
  rm rmdir ls cat grep egrep fgrep chmod chown chgrp cp mv mkdir touch wc head tail du stat file basename dirname echo kill
  md5sum sha1sum sha256sum diff gzip gunzip
`)

/** `--pager=x`, `-to-command x`: what comes after it is a program. */
const NAMES_PROGRAM =
  /^(?!--no-)--?[\w-]*(?:command|cmd|program|prog|exec|action|rsh|pager|editor|shell|hook|script|helper|plugin|interpreter)(?:=|$)/i
/** A long option may be cut: `--to-com` is `--to-command` to tar, `--ev` is `--eval` to make. */
const LONG = `
  --to-command --checkpoint-action --use-compress-program --compress-program --rsh --rsync-path --rmt-command --eval --exec
  --exec-batch --exec-path --pager --info-script --new-volume-script --config --config-env --command --shell --editor --askpass
  --use-askpass --hostname-bin --upload-pack --receive-pack --open-files-in-pager --extcmd --unzip-command --environment-overrides
`
  .trim()
  .split(/\s+/)
const FIND_RUNS = set('-exec -execdir -ok -okdir')
const GIT = set(`
  add am apply blame branch checkout cherry cherry-pick clean clone commit config count-objects describe diff fetch format-patch
  fsck gc grep help init log ls-files ls-remote ls-tree merge merge-base mv name-rev notes prune pull push range-diff rebase reflog
  remote reset restore rev-list rev-parse revert rm shortlog show show-ref stash status submodule switch symbolic-ref tag version
  worktree cat-file
`)
/** Settings of git that name no program and no other file with settings. */
const GIT_SETTING =
  /^(?:user\.(?:name|email)|init\.defaultbranch|pull\.(?:rebase|ff)|push\.(?:default|autosetupremote)|core\.(?:autocrlf|filemode|ignorecase)|color\.\w+|fetch\.prune)$/i
const NPM = set(`
  run run-script test t start stop ci install i add remove rm uninstall un update up audit outdated ls list publish pack version
  view info prune dedupe build
`)
/** `yarn dev` is `npm run dev`, but these are its own words, and start or fetch another program or set how it works. */
const YARN = set(`
  dlx exec node create init config set plugin global link unlink policies workspace workspaces import npm patch patch-commit unplug
`)
const UV = set('pip sync lock add remove venv build publish tree version')
/** What the shell of a database starts, reads or writes by itself. */
const DATABASE_RUNS =
  /^\s*[.\\!]|\n\s*[.\\!]|\\|\b(?:system|source|program|load_extension|readfile|writefile|edit|outfile|dumpfile|load_file|eval)\b|^-(?:f|-file|init|cmd|-?init-command)/i

/** `X='$(shell ls)'`, `X!=ls`, and the variables that say what make starts. */
const MAKE_RUNS = /[$`]|!=|^(?:SHELL|\.SHELLFLAGS|MAKE\w*|GNUMAKEFLAGS)\s*[:+?]*=/

const shortWith = (arg: string, letters: string) =>
  /^-[A-Za-z]/.test(arg) && [...letters].some((letter) => arg.includes(letter))

/** The word of a git command after which only text follows: a message starts nothing, whatever it says. */
export const isMessage = (args: readonly Word[], at: number): boolean => {
  const { raw } = args[at]!
  const quoted = /^(?:"[\s\S]*"|'[\s\S]*')$/.test(raw)
  const before = args[at - 1]?.value ?? ''
  return (
    ['commit', 'tag', 'merge', 'notes', 'stash'].includes(args[0]?.value ?? '') &&
    ((quoted && /^(?:-[a-z]*m|--message)$/.test(before)) || /^--message=["']/.test(raw))
  )
}

/** Its own command and what follows, without `-C folder` and the like before it. */
export function gitWords(args: readonly string[]): readonly string[] {
  const at = args.findIndex((arg) => !arg.startsWith('-'))
  if (at < 0) return []
  return args[at - 1] === '-C' ? gitWords(args.slice(at + 1)) : args.slice(at)
}

function gitHandsOn(args: readonly string[]): boolean {
  // Before its own command: `-c alias.x='!…'`, `--exec-path`, `--git-dir` with settings of its own.
  const at = args.findIndex((arg) => !arg.startsWith('-'))
  const before = at < 0 ? args : args.slice(0, at)
  if (before.some((arg) => !/^(?:-C|-P|--no-pager|--version|--help|--no-optional-locks)$/.test(arg)))
    return true // prettier-ignore
  if (before.includes('-C')) return before.at(-1) !== '-C' || gitHandsOn(args.slice(at + 1))
  if (at < 0) return false
  const [name = '', ...rest] = args.slice(at)
  // Any other word is an alias, which may start anything, or a program of its own.
  if (!GIT.has(name)) return true
  if (rest.some((arg) => /\bext::/i.test(arg))) return true
  switch (name) {
    case 'rebase':
      return rest.some((arg) => shortWith(arg, 'x'))
    case 'config': {
      const words = rest.filter((arg) => !arg.startsWith('-'))
      const reads = rest.some((arg) => /^(?:-l|--list|--get(?:-all)?)$/.test(arg))
      return !reads && !GIT_SETTING.test(words[0] ?? '')
    }
    case 'grep':
      return rest.some((arg) => shortWith(arg, 'O'))
    case 'clone':
      return rest.some((arg) => shortWith(arg, 'uc') || arg.startsWith('--te'))
    case 'init':
      return rest.some((arg) => arg.startsWith('--te'))
    case 'submodule':
      return rest.includes('foreach')
  }
  return false
}

/** Whether this program is told to start another one that no list would see. */
export function handsOn(name: string, args: readonly string[]): boolean {
  if (name === 'wait') return args.some((arg) => /^-[a-z]*p/.test(arg))
  if (takesAnything(name)) return name === 'printf' && args.some((arg) => arg.startsWith('-v'))
  if (args.some((arg) => NAMES_PROGRAM.test(arg) && !(name === 'find' && FIND_RUNS.has(arg))))
    return true
  if (
    args.some((arg) => {
      const [option = ''] = arg.split('=')
      return option.length > 2 && option.startsWith('--') && LONG.some((one) => one.startsWith(option))
    })
  )
    return true // prettier-ignore
  if (INTERPRETER.test(name)) {
    const [script = '-'] = args
    if (/^(?:bun|deno)$/.test(name))
      return !/^(?:test|install|build|fmt|lint|check|run)$/.test(script) || /^-|:/.test(args[1] ?? '') // prettier-ignore
    if (name === 'python3' && script === '-m') return !/^(?:pytest|venv)$/.test(args[1] ?? '')
    // It must be a file that has a name.
    return /^-|:\/\//.test(script) || /^(?:stdin|\d*)$/i.test(script.split('/').at(-1)!)
  }
  if (DATABASE.test(name)) return args.some((arg) => DATABASE_RUNS.test(arg))
  const [first = ''] = args.filter((arg) => !arg.startsWith('-'))
  switch (name) {
    case 'git':
      return gitHandsOn(args)
    case 'tar':
    case 'bsdtar':
      return args.some(
        (arg, at) => shortWith(arg, 'IFP') || arg.startsWith('--ab') || (at === 0 && /^[A-Za-z]*[IFP]/.test(arg)), // prettier-ignore
      )
    case 'rsync':
      return args.some((arg) => shortWith(arg, 'e'))
    case 'zip':
      return args.some((arg) => shortWith(arg, 'T'))
    // `unzip -:` lets a file out of the folder.
    case 'unzip':
      return args.some((arg) => /^-[^-]*:/.test(arg))
    case 'yarn':
      if (args.length === 1 && /^[a-z][\w:-]*$/i.test(first)) return YARN.has(first) || INTERPRETER.test(first) // prettier-ignore
      return !NPM.has(first)
    case 'npm':
    case 'pnpm':
      return !NPM.has(first)
    case 'uv':
      return !UV.has(first)
    case 'poetry':
    case 'bundle':
      return args.some((arg) => /^(?:run|exec|shell|open|console|self)$/.test(arg))
    case 'make':
    case 'gmake':
      return args.some((arg) => shortWith(arg, 'EefI') || arg.startsWith('--f') || arg.startsWith('--mak') || MAKE_RUNS.test(arg)) // prettier-ignore
    case 'cmake':
      return args.some((arg) => /^-[PE]/.test(arg))
    case 'fd':
    case 'fdfind':
      return args.some((arg) => shortWith(arg, 'xX'))
    case 'find':
      // With `-execdir ./x` the place is one that was found.
      return args.some((arg, at) => /^-(?:fprint|fls)/.test(arg) || (/^-(?:exec|ok)dir$/.test(arg) && !takesAnything(args[at + 1] ?? ''))) // prettier-ignore
    case 'curl':
      return args.some((arg) => shortWith(arg, 'KJ') || /%output|^--remote-h/.test(arg)) // prettier-ignore
    case 'wget':
      return args.some((arg) => shortWith(arg, 'ie') || arg.startsWith('--in') || arg.startsWith('--content-d')) // prettier-ignore
    case 'apt':
    case 'apt-get':
      return args.some((arg) => shortWith(arg, 'oc') || arg.startsWith('--op'))
  }
  return false
}
