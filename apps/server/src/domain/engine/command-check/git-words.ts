import type { CheckText, PatternRow } from './text.ts'

// Git's flags wherever they stand and however they are bundled: `git push -uf`, `git clean -d -f`, `git reset HEAD~1 --hard`.
// Beside Hermes' own rows (`patterns-vcs.ts`), which want them in one place.

const COMMANDS = ['push', 'reset', 'clean', 'branch'] as const
type GitCommand = (typeof COMMANDS)[number]

/** Whether some `git <name>` in the text has words that pass. One pass; ` -- ` ends the flags. */
const words =
  (name: GitCommand, passes: (words: readonly string[]) => boolean) =>
  (text: CheckText): boolean =>
    text.flags.split(/[;|&\n]+/).some((command) => {
      let own: string[] | null = null
      let before = ''
      for (const written of command.split(/\s+/)) {
        const word = written.replace(/^["']+/, '')
        const next = /\bgit$/.test(before) && COMMANDS.find((known) => word.startsWith(known))
        if (next) {
          if (own && passes(own)) return true
          own = next === name ? [] : null
        } else if (word === '--') {
          if (own && passes(own)) return true
          own = null
        } else own?.push(word)
        before = word
      }
      return own !== null && passes(own)
    })

/** A letter among bundled short flags. Case counts: `-D` isn't `-d`. */
const has = (list: readonly string[], letter: string): boolean =>
  list.some(
    (word) => /^-[A-Za-z0-9]/.test(word) && /^-[A-Za-z0-9]*/.exec(word)![0].includes(letter),
  )
const hasLong = (list: readonly string[], pattern: RegExp): boolean =>
  list.some((word) => pattern.test(word))

const FORCE = /^--f(?:o(?:rce?)?)?\b/
const DELETE = /^--d(?:e(?:l(?:e(?:te?)?)?)?)?\b/

export const GIT_ROWS: readonly PatternRow[] = [
  {
    // `+main` forces one branch, `--mirror` all of them, and it deletes those that aren't here.
    key: 'git force push (rewrites remote history)',
    needs: ['+', '--m'],
    test: words('push', (list) => hasLong(list, /^(?:\+.|--m(?:i(?:r(?:r(?:or?)?)?)?)?\b)/)),
  },
  {
    key: 'git force push short flag (rewrites remote history)',
    needs: ['push'],
    test: words('push', (list) => has(list, 'f')),
  },
  {
    key: 'git reset --hard (destroys uncommitted changes)',
    needs: ['reset'],
    test: words('reset', (list) => hasLong(list, /^--ha(?:rd?)?\b/)),
  },
  {
    key: 'git clean with force (deletes untracked files)',
    needs: ['clean'],
    test: words('clean', (list) => has(list, 'f') || hasLong(list, FORCE)),
  },
  {
    key: 'git branch force delete',
    needs: ['branch'],
    test: words(
      'branch',
      (list) =>
        has(list, 'D') ||
        ((has(list, 'd') || hasLong(list, DELETE)) && (has(list, 'f') || hasLong(list, FORCE))),
    ),
  },
]
