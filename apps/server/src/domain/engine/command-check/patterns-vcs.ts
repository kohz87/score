// Adapted from tools/approval_detection.py of NousResearch/hermes-agent (MIT, Copyright (c) 2025 Nous Research).
import { inOrder, type CheckText, type PatternRow } from './text.ts'

// Git commands that lose work. git's own options (`git -C ../app push`) are gone from the text before these run.

const PUSH = /\bgit\s+push\b/g
const BRANCH = /\bgit\s+branch\b/g
const DELETES = /-d\b|--delete\b/g
const FORCES = /-f\b|--force\b/g

const inOneCommand =
  (...patterns: readonly RegExp[]) =>
  ({ simple }: CheckText): boolean =>
    simple.some((command) => inOrder(command, ...patterns))

export const VCS_ROWS: readonly PatternRow[] = [
  {
    key: 'git reset --hard (destroys uncommitted changes)',
    needs: ['git'],
    test: ({ low }) => /\bgit\s+reset\s+--h(?:a(?:rd?)?)?\b/.test(low),
  },
  {
    key: 'git force push (rewrites remote history)',
    needs: ['git'],
    test: ({ low }) => inOrder(low, PUSH, /--forc[a-z]*\b/g),
  },
  {
    key: 'git force push short flag (rewrites remote history)',
    needs: ['git'],
    test: ({ low }) => inOrder(low, PUSH, /-f\b/g),
  },
  {
    key: 'git clean with force (deletes untracked files)',
    needs: ['git'],
    test: ({ low }) => /\bgit\s+clean\s+-\S*f/.test(low),
  },
  {
    // Case counts: `-d` only deletes a merged branch. Python: `(?-i:-D)` within an expression that ignores case.
    key: 'git branch force delete',
    needs: ['git'],
    test: ({ flags }) => /\bgit\s+branch\s+-D\b/.test(flags),
  },
  {
    key: 'git branch force delete (long flags)',
    needs: ['git'],
    test: inOneCommand(BRANCH, DELETES, FORCES),
  },
  {
    key: 'git branch force delete (long flags, force-first)',
    needs: ['git'],
    test: inOneCommand(BRANCH, FORCES, DELETES),
  },
]
