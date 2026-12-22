import { inOrder, type CheckText, type PatternRow } from './text.ts'

// What Score adds to Hermes' categories.

/** Score can't tell what a command does. It can't be put on "Go ahead"; the card says "Score can't check this command". */
export const TOO_COMPLEX = 'too complex to check'
const DELETE_REPOSITORY = 'delete a repository'
export const SCORE_KEYS: readonly string[] = [DELETE_REPOSITORY, TOO_COMPLEX]

const DELETE = /(?:-x|--request|--method)[\s=]*["']?delete\b|\b(?:https?|xh)\s+delete\b/
/** The repository itself, not something in it: `repos/<owner>/<name>` or `projects/<id>`, and then the address ends. */
const REPOSITORY =
  /\brepos\/[^\s/"'`?;&|()]+\/[^\s/"'`?;&|()]+\/?(?=[\s"'`?;&|()]|$)|\/projects\/[^\s/"'`?;&|()]+\/?(?=[\s"'`?;&|()]|$)/

const removesRepository = (text: CheckText): boolean =>
  ['gh', 'glab'].some((name) =>
    text.reaches(text.ending(name), (word, next) => word === 'repo' && /^delete\b/.test(next)),
  ) || text.low.split(/[;|\n]+/).some((command) => DELETE.test(command) && REPOSITORY.test(command))

export const SCORE_ROWS: readonly PatternRow[] = [
  { key: DELETE_REPOSITORY, needs: ['delete'], test: removesRepository },
  {
    // `git push origin +main` forces that one branch without a flag.
    key: 'git force push (rewrites remote history)',
    needs: ['+'],
    test: ({ simple }) =>
      simple.some((command) => inOrder(command, /\bgit\s+push\b/g, /\s["']?\+[\w*]/g)),
  },
]

/** Categories a rule may hold whose patterns Score leaves out. */
export const WINDOWS_KEYS: { reason: string; keys: readonly string[] } = {
  reason: 'the sandbox is Linux',
  keys: [
    'Windows cmd destructive delete',
    'Windows PowerShell destructive delete',
    'PowerShell encoded command execution',
    'PowerShell destructive delete (Remove-Item)',
    'Windows destructive delete (recursive/quiet switch)',
    'pipe remote content to PowerShell (iwr | iex)',
    'execute remote content via Invoke-Expression',
    'force kill processes (taskkill /F)',
    'force kill processes (Stop-Process -Force)',
    'format filesystem (Format-Volume)',
    'wipe disk (Clear-Disk)',
    'disk partitioning (diskpart)',
    'format drive (format.com)',
    'wipe free space (cipher /w)',
    'grant Everyone access (icacls)',
    'reset ACLs recursively (icacls /reset)',
    'delete volume shadow copies (vssadmin)',
    'delete backups (wbadmin)',
    'modify boot configuration (bcdedit /set)',
    'registry delete (reg delete)',
    'registry value delete (Remove-ItemProperty -Force)',
    'force stop service (Stop-Service -Force)',
    'stop/delete service (sc)',
    'access to SSH keys (Windows path)',
    'access to Hermes secrets (Windows path)',
  ],
}
