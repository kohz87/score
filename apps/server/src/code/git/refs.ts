// Names of branches and ids of commits, before they stand in an argument of Git (RT.U4-4). Pure.

export const BRANCH_MAX = 200

/** Not even in a part of a name: Git's own list. */
// eslint-disable-next-line no-control-regex
const NEVER = /[\u0000-\u0020\u007f~^:?*[\\]|\.\.|@\{|\/\//

/** Git's rules for the name of a branch (`check-ref-format`), and besides: at most 200 characters, and no other white space. */
export function isBranch(name: string): boolean {
  if (name === '' || name.length > BRANCH_MAX || !name.isWellFormed()) return false
  if (name === '@' || name === 'HEAD' || /^[-/]|[/.]$|\s/u.test(name) || NEVER.test(name))
    return false
  return name.split('/').every((part) => !part.startsWith('.') && !part.endsWith('.lock'))
}

export const isId = (text: string): boolean => /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(text)
