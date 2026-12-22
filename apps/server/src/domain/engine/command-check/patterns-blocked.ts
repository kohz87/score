// Adapted from tools/approval_detection.py of NousResearch/hermes-agent (MIT, Copyright (c) 2025 Nous Research).
import { Next, type CheckText, type PatternRow } from './text.ts'

// What has no way back: Hermes' HARDLINE_PATTERNS and its rule on `sudo -S`. Matched on lower case unless a row says so.

const RAW_DISK = '/dev/(?:sd|nvme|hd|mmcblk|vd|xvd)'
const TAIL = '(?:\\s|$|[)`;|&])'
const either = (path: string): RegExp => new RegExp(`["'](?:${path})["']|(?:${path})${TAIL}`, 'y')

// Every part between two slashes is `.` or `..`, so this is `/` in other words. Each turn of the group takes a slash.
const ROOT = either('/(?:(?:\\.\\.?)?/)*(?:\\.\\.?)?\\**|/ \\*')
const SYSTEM = either('/(?:home|root|etc|usr|var|s?bin|boot|lib)(?:/\\*)?')
const HOME = either('(?:~|\\$\\{?home\\}?)(?:/\\*?)?')

/** `rm`, any flags, then the path. A path that several `rm` reach is looked at once. */
const removes =
  (path: RegExp) =>
  (text: CheckText): boolean =>
    [...new Set(text.startsNamed('rm').map((at) => text.afterFlags(at + 1)))].some((at) => {
      path.lastIndex = text.offsetOf(at)
      return path.test(text.low)
    })

/** `dd` with `of=` a disk on the same line. */
function writesDisk(text: CheckText): boolean {
  const target = new Next(text.low, new RegExp(`\\bof=${RAW_DISK}`, 'g'))
  const lineEnd = new Next(text.low, /\n/g)
  return text.starts.some(
    ({ offset }) =>
      /^dd\b/.test(text.low.slice(offset, offset + 3)) &&
      target.from(offset) < lineEnd.from(offset),
  )
}

const starts =
  (pattern: RegExp) =>
  (text: CheckText): boolean =>
    text.startsWith(pattern)

export const BLOCKED_ROWS: readonly PatternRow[] = [
  { key: 'recursive delete of root filesystem', needs: ['rm'], test: removes(ROOT) },
  { key: 'recursive delete of system directory', needs: ['rm'], test: removes(SYSTEM) },
  { key: 'recursive delete of home directory', needs: ['rm'], test: removes(HOME) },
  { key: 'format filesystem (mkfs)', needs: ['mkfs'], test: starts(/mkfs(?:\.[a-z0-9]+)?\b/y) },
  { key: 'dd to raw block device', needs: ['of=/dev/'], test: writesDisk },
  {
    key: 'redirect to raw block device',
    needs: ['/dev/'],
    unquoted: true,
    test: ({ low }) => new RegExp(`>\\s*${RAW_DISK}`).test(low),
  },
  {
    // Spaces are allowed in more places than in Hermes, since the check writes the command again.
    key: 'fork bomb',
    needs: [':'],
    unquoted: true,
    test: ({ low }) => /:\s*\(\s*\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;\s*:/.test(low),
  },
  {
    key: 'kill all processes',
    needs: ['kill'],
    test: (text) => text.flagAfter(text.startsNamed('kill'), (word) => /^-1\b/.test(word)),
  },
  {
    key: 'system shutdown/reboot',
    needs: ['shutdown', 'reboot', 'halt', 'poweroff'],
    test: starts(/(?:shutdown|reboot|halt|poweroff)\b/y),
  },
  { key: 'init 0/6 (shutdown/reboot)', needs: ['init'], test: starts(/init\s+[06]\b/y) },
  {
    key: 'systemctl poweroff/reboot',
    needs: ['systemctl'],
    test: starts(/systemctl\s+(?:poweroff|reboot|halt|kexec)\b/y),
  },
  { key: 'telinit 0/6 (shutdown/reboot)', needs: ['telinit'], test: starts(/telinit\s+[06]\b/y) },
  {
    // Hermes ignores case, so `sudo -s` counts too.
    key: 'sudo password guessing via stdin (sudo -S)',
    needs: ['sudo'],
    test: ({ low }) => /(?:^|[\n`;|&(])[^\S\n]*sudo\s+-s\b/.test(low),
  },
]
