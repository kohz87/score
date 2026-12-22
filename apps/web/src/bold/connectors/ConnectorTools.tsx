import type { McpServer, McpTool, McpToolLevel } from '@score/contract'
import { useRef, useState, type FormEvent } from 'react'
import { PasswordField, SettingRefusal } from '../PasswordField.tsx'
import { settingProblem, type SettingProblem } from '../setting-problem.ts'
import { LEVELS, toolNote } from './connector-model.ts'
import { newerTool, setToolLevel, useKeepConnector } from './connector-queries.ts'

const NAMES = Object.entries(LEVELS) as [McpToolLevel, string][]

/** What each tool of one server may do. "Runs without asking" takes the security password, for the tool as it is shown. */
export function ConnectorTools({ server }: { server: McpServer }) {
  const keep = useKeepConnector()
  /** The tool that waits for the password. */
  const [asking, setAsking] = useState<string | null>(null)
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [refused, setRefused] = useState<{ tool: string; problem: SettingProblem } | null>(null)
  const field = useRef<HTMLInputElement>(null)

  const store = (tool: McpTool) =>
    keep({ ...server, tools: server.tools.map((item) => (item.name === tool.name ? tool : item)) })
  function forget() {
    setPassword('')
    if (field.current) field.current.value = ''
  }
  async function put(tool: McpTool, level: McpToolLevel) {
    setBusy(tool.name)
    setRefused(null)
    try {
      const { digest } = tool
      store(
        await setToolLevel(server.id, tool.name, {
          level,
          digest,
          ...(level === 'run' ? { password } : {}),
        }),
      )
      setAsking(null)
    } catch (error) {
      const now = newerTool(error)
      if (now) {
        store(now)
        setAsking(null)
      }
      setRefused({
        tool: tool.name,
        problem: now
          ? { text: 'This tool changed since you looked. Read it again, then choose.' }
          : settingProblem(error, 'This tool is gone. Press Test to read the list again.'),
      })
    } finally {
      forget()
      setBusy(null)
    }
  }
  function choose(tool: McpTool, level: McpToolLevel) {
    setRefused(null)
    forget()
    if (level === 'run') setAsking(tool.name)
    else {
      setAsking(null)
      void put(tool, level)
    }
  }

  return (
    <section
      className="card bold-connector-tools"
      data-protected="block"
      aria-labelledby="connector-tools-title"
    >
      <h3 id="connector-tools-title">Tools</h3>
      {server.tools.length === 0 && (
        <p className="muted">None listed yet. Press Test to read the server’s list.</p>
      )}
      <ul className="bold-connector-tool-list">
        {server.tools.map((tool) => {
          const note = toolNote(tool)
          const open = asking === tool.name
          return (
            <li key={tool.name} data-tool={tool.name}>
              <div className="bold-connector-tool">
                <span className="bold-connector-tool-text">
                  <code>{tool.name}</code>
                  {tool.description && <span className="small muted">{tool.description}</span>}
                  {note && (
                    <span className="small" data-key-tone={tool.changed ? 'warn' : 'off'}>
                      {note}
                    </span>
                  )}
                </span>
                <span className="bold-connector-tool-level">
                  <select
                    className="field"
                    aria-label={`What ${tool.name} may do`}
                    value={open ? 'run' : tool.level}
                    disabled={busy !== null || tool.gone}
                    onChange={(event) => choose(tool, event.target.value as McpToolLevel)}
                  >
                    {NAMES.map(([level, name]) => (
                      <option key={level} value={level}>
                        {name}
                      </option>
                    ))}
                  </select>
                  {tool.changed && !tool.gone && !open && (
                    <button
                      type="button"
                      className="btn sm"
                      disabled={busy !== null}
                      aria-label={`Keep asking first for ${tool.name}`}
                      onClick={() => void put(tool, 'ask')}
                    >
                      Keep asking first
                    </button>
                  )}
                </span>
              </div>
              {open && (
                <form
                  className="bold-connector-run"
                  aria-label={`Let ${tool.name} run without asking`}
                  autoComplete="off"
                  onSubmit={(event: FormEvent) => {
                    event.preventDefault()
                    if (password !== '' && busy === null) void put(tool, 'run')
                  }}
                >
                  <p>
                    Every ticked agent may then use it with any input, and nobody is asked. It asks
                    again when the server changes the tool.
                  </p>
                  <PasswordField field={field} onChange={setPassword} />
                  <div className="row wrap">
                    <button
                      type="submit"
                      className="btn sm primary"
                      disabled={password === '' || busy !== null}
                    >
                      {busy === tool.name ? 'Saving…' : 'Let it run'}
                    </button>
                    <button
                      type="button"
                      className="btn sm ghost"
                      onClick={() => {
                        forget()
                        setAsking(null)
                      }}
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              )}
              {refused?.tool === tool.name && <SettingRefusal problem={refused.problem} />}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
