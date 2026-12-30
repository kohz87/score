import { isBlockedName } from '../../../workspace/policy.ts'

// Which names inside a project a command in the box may not read or change (decision 266).

/** Files with values and keys. A translation is often called `auth.json`, and that of a program lies in the home folder. */
export const isHidden = (name: string): boolean =>
  isBlockedName(name) && name.toLowerCase() !== 'auth.json'

/** What Claude Code and Codex go by, in any folder. */
const RULES = new Set(['.claude', '.mcp.json', '.codex'])
export const isRules = (name: string): boolean => RULES.has(name.toLowerCase())

/** What they read as the words of the person, at the top of the folder and in its copies. */
const WORDS = new Set(['claude.md', 'claude.local.md', 'agents.md'])
export const isWords = (name: string): boolean => WORDS.has(name.toLowerCase())

/** Editors and hook managers run what stands in these outside the box. */
const RUNS_OUTSIDE = new Set(['.husky', '.vscode', '.idea', '.envrc'])
export const isRunOutside = (name: string): boolean => RUNS_OUTSIDE.has(name.toLowerCase())

/** Copies of the project for the program's own agents, below `.claude`. */
export const COPIES = 'worktrees'
/** Not looked into: packages, whose files nobody goes by. */
export const PACKAGES = 'node_modules'
/** What is added to the name of something that was made in the box and that a program outside would go by. */
export const SET_ASIDE = '.made-in-the-box'
