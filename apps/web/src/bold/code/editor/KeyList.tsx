import { isMac, shortcutLabel } from '../../../routes/knowledge/EditorToolbarControls.tsx'
import { QuickBox } from './QuickBox.tsx'

const keys = (other: string, mac = other) => shortcutLabel(isMac() ? mac : other)
export const SAVE_KEY = () => keys('Mod-S')
export const FIND_KEY = () => keys('Mod-F')
export const FILE_KEY = () => keys('Mod-P')
export const SEARCH_KEY = () => keys('Mod-Shift-F')
export const LINE_KEY = () => keys('Ctrl-G')
export const ASK_KEY = () => keys('Mod-I')

const list = () =>
  [
    ['Save', SAVE_KEY()],
    ['Go to a file', FILE_KEY()],
    ['Go to a line', LINE_KEY()],
    ['Ask about these lines, or the file', ASK_KEY()],
    ['Find in this file', FIND_KEY()],
    ['Find and replace', keys('Ctrl-H', 'Alt-Mod-F')],
    ['Search in all files', SEARCH_KEY()],
    ['Choose the next same word too', keys('Mod-D')],
    ['Make it a comment, or not', keys('Mod-/')],
    ['Move the line', keys('Alt-↑ ↓')],
    ['Fold these lines', keys('Ctrl-Shift-[', 'Mod-Alt-[')],
    ['Show suggestions', 'Ctrl+Space'],
    ['Indent, or take a suggestion', 'Tab'],
    ['Leave the text by keyboard', 'Esc, then Tab'],
  ] as const

/** Behind the "?" over the text. */
export function KeyList({ onClose }: { onClose: () => void }) {
  return (
    <QuickBox label="Keys" onClose={onClose}>
      <div className="code-quick-head">
        <h2>Keys</h2>
        <button type="button" className="btn sm" autoFocus onClick={onClose}>
          Close
        </button>
      </div>
      <dl className="code-keys">
        {list().map(([what, key]) => (
          <div key={what}>
            <dt>{what}</dt>
            <dd>
              <kbd>{key}</kbd>
            </dd>
          </div>
        ))}
      </dl>
    </QuickBox>
  )
}
