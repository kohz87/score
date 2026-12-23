import type { AgentDetail, AgentProfile } from '@score/contract'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useId, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router'
import { agentDisplayName } from '../bold-agents.ts'
import { boldAgentScreenLink, boldSettingsSectionLink } from '../bold-links.ts'
import { settingProblem } from '../setting-problem.ts'
import { sandboxStatusQuery } from './place-queries.ts'
import { useProfilePatch } from './profile-queries.ts'
import './screen-switch.css'

/** "Screen and browser" of a Score agent (RT.R6-9). It opens nothing by itself, so it takes no password; off ends things, so it asks. */
export function ScreenSwitch({ agent, profile }: { agent: AgentDetail; profile: AgentProfile }) {
  const client = useQueryClient()
  const status = useQuery(sandboxStatusQuery)
  const save = useProfilePatch(agent.id)
  const [asking, setAsking] = useState(false)
  const box = useRef<HTMLInputElement>(null)
  const whole = useRef<HTMLDivElement>(null)
  const no = useRef<HTMLButtonElement>(null)
  const id = useId()
  const name = agentDisplayName(agent)
  const { screen } = profile
  const desk = status.data?.desk
  useEffect(() => {
    if (asking) no.current?.focus()
  }, [asking])
  // It comes with the profile, after the page went to where its section stood.
  const wanted = useLocation().hash === '#agent-screen'
  useEffect(() => {
    if (wanted) whole.current?.scrollIntoView?.({ block: 'center' })
  }, [wanted])
  const close = () => {
    setAsking(false)
    box.current?.focus()
  }
  const turn = (on: boolean) =>
    save.mutate(
      { screen: on },
      {
        onSettled: () => {
          close()
          void client.invalidateQueries({ queryKey: ['bot-screen', agent.id] })
        },
      },
    )
  return (
    <div ref={whole} className="bold-screen-switch" id="agent-screen" data-protected="flex">
      <label className="check">
        <input
          ref={box}
          type="checkbox"
          role="switch"
          checked={screen}
          disabled={save.isPending}
          aria-describedby={id}
          onChange={() => {
            save.reset()
            if (screen) setAsking(!asking)
            else turn(true)
          }}
        />
        <b>Screen and browser</b>
      </label>
      <p id={id}>
        It works in a browser of its own, without your files and sign-ins. It asks before it opens a
        site, and once before it clicks or types there.
      </p>
      {desk && !desk.ready && (
        <p>
          This computer isn’t ready for it. {desk.reason}{' '}
          <Link className="link" to={boldSettingsSectionLink('computer')}>
            Open Settings › Computer
          </Link>
        </p>
      )}
      {screen && !asking && (
        <Link className="link" to={boldAgentScreenLink(agent.id)}>
          Open {name}’s screen
        </Link>
      )}
      {asking && screen && (
        <div
          className="bold-screen-switch-off"
          role="group"
          aria-label={`Turn off ${name}’s screen`}
        >
          <p>
            Its screen goes off now, also in the middle of a job. Questions about its browser are
            closed, and it asks anew for every site when you turn this on again. What its browser is
            signed in to stays until you remove {name}.
          </p>
          <div>
            <button
              type="button"
              className="btn primary"
              disabled={save.isPending}
              onClick={() => turn(false)}
            >
              {save.isPending ? 'Turning off…' : 'Turn off'}
            </button>
            <button ref={no} type="button" className="btn ghost" onClick={close}>
              Keep it on
            </button>
          </div>
        </div>
      )}
      {save.isError && (
        <p role="alert">{settingProblem(save.error, 'This agent is gone. It was removed.').text}</p>
      )}
    </div>
  )
}
