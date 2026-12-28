import { settingProblem } from '../setting-problem.ts'
import { GONE, outcomeWords, telling, triedWords, watchedWords } from './long-work-model.ts'
import { ReadWindow, type LongWindowProps } from './ReadWindow.tsx'

/** The folder's own rules, by the names of their files, and whether its checks work. Never what is in the files. */
export function FolderRulesWindow({ now, rules, acts, onClose }: LongWindowProps) {
  const { folder, instructions, before, after, changed, tried, notes } = now.rules
  const main = telling(tried)
  const first = rules === 'new' || rules === 'changed'
  const names = (list: string[]) => (list.length > 0 ? list.join(', ') : 'none')
  return (
    <ReadWindow title="Folder rules" wide onClose={onClose}>
      <p className="bold-lw-mono">{folder}</p>
      <dl className="bold-lw-files">
        <div>
          <dt>Instructions</dt>
          <dd>{names(instructions)}</dd>
        </div>
        <div>
          <dt>Before each command</dt>
          <dd>{names(before)}</dd>
        </div>
        <div>
          <dt>After each changed file</dt>
          <dd>{names(after)}</dd>
        </div>
      </dl>
      <h3>Do the checks work?</h3>
      <p role="status" className="bold-lw-result" data-rules={rules}>
        {
          {
            new: 'Not tried yet',
            trying: 'Trying them…',
            passed: triedWords(now.rules),
            none: 'There are no checks before a command',
            failed: 'The checks don’t work',
            changed: 'Rules changed',
            gone: 'The checks are gone',
          }[rules]
        }
      </p>
      {rules === 'new' && (
        <p>
          Score shows them made-up commands that they should refuse, such as a push. The commands
          never run.
        </p>
      )}
      {rules === 'changed' && (
        <p>
          {changed.length > 0 ? `Different since they were tried: ${changed.join(', ')}. ` : ''}
          Long work pauses until they pass again.
        </p>
      )}
      {rules === 'gone' && (
        <p>
          This folder had checks before a command. They were removed or switched off, so long work
          pauses. Bring them back, or switch “No time limit” off and on again to go on without them.
        </p>
      )}
      {(rules === 'passed' || rules === 'failed') && main && (
        <>
          <pre className="bold-lw-code" tabIndex={0} role="group" aria-label="What the checks said">
            {`${main.command}\n\n${outcomeWords(main)}${main.words ? `:\n${main.words}` : ''}`}
          </pre>
          <details>
            <summary>All {tried.length} made-up commands</summary>
            <ul className="bold-lw-tried">
              {tried.map((item) => (
                <li key={item.command}>
                  <code>{item.command}</code>
                  <span>{outcomeWords(item)}</span>
                </li>
              ))}
            </ul>
          </details>
        </>
      )}
      {rules === 'failed' && (
        <p>None of these commands ran. Long work can’t be used in this folder until they pass.</p>
      )}
      {rules !== 'new' &&
        rules !== 'trying' &&
        rules !== 'gone' &&
        notes.map((note) => <p key={note}>{note}</p>)}
      {now.rules.watched.length > 0 && rules !== 'gone' && (
        <p>
          {watchedWords(now.rules)} Made-up commands can’t prove what a check does with a real one.
        </p>
      )}
      {acts.tryRules.isError && (
        <p role="alert">{settingProblem(acts.tryRules.error, GONE).text}</p>
      )}
      <div className="bold-lw-acts">
        <button
          type="button"
          className={`btn ${first || rules === 'failed' ? 'primary' : 'ghost'}`}
          disabled={rules === 'trying'}
          onClick={() => acts.tryRules.mutate()}
        >
          {first || rules === 'trying' ? 'Try them' : 'Try again'}
        </button>
      </div>
    </ReadWindow>
  )
}
