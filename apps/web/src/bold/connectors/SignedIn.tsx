import type { FinishSignInRequest } from '@score/contract'
import { FinishSignInRequestSchema } from '@score/contract'
import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'
import { ApiError } from '../../data/api.ts'
import { settingProblem } from '../setting-problem.ts'
import { connectorsQuery } from './connector-queries.ts'
import { finishSignIn } from './sign-in-queries.ts'
import './connectors.css'

const OVER = 'This sign-in is over, or it began in another browser. Start it again in this one.'

/** What the service wrote into the return address. Null: nobody comes from a sign-in. */
function backFrom(search: string): FinishSignInRequest | null {
  const said = new URLSearchParams(search)
  const fields = ['state', 'code', 'error', 'iss'].flatMap((name) => {
    const value = said.get(name)
    return value === null ? [] : [[name, value]]
  })
  return FinishSignInRequestSchema.safeParse(Object.fromEntries(fields)).data ?? null
}

/** Where a service sends the person back to (RT.R3-10). The code leaves the address before anything else happens. */
export function SignedIn() {
  const { search } = useLocation()
  const navigate = useNavigate()
  const client = useQueryClient()
  const [back] = useState(() => backFrom(search))
  const [problem, setProblem] = useState(back ? '' : OVER)
  const sent = useRef(false)
  useEffect(() => {
    if (search !== '') void navigate({ search: '' }, { replace: true })
    if (!back || sent.current) return
    sent.current = true
    finishSignIn(back).then(
      async (ids) => {
        await client.invalidateQueries({ queryKey: connectorsQuery.queryKey })
        await navigate(`/b/connectors?connector=${encodeURIComponent(ids[0]!)}`, { replace: true })
      },
      (error: unknown) =>
        setProblem(
          error instanceof ApiError && error.code === 'not_paired'
            ? 'This browser isn’t paired with Score, so the sign-in can’t end here. Open Connectors in the browser where you began, and start it there again.'
            : settingProblem(error, OVER).text,
        ),
    )
  }, [back, client, navigate, search])
  return (
    <div className="page bold-settings-page bold-connectors" data-ui-page="connectors">
      <h1>Sign-in</h1>
      {problem === '' ? (
        <p role="status">Signing in…</p>
      ) : (
        <>
          <p role="alert">{problem}</p>
          <p>
            <Link className="btn" to="/b/connectors">
              Open Connectors
            </Link>
          </p>
        </>
      )}
    </div>
  )
}
