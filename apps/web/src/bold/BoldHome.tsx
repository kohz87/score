import { useState } from 'react'
import { Navigate, useLocation, useNavigationType } from 'react-router'
import { BoldFirstRun } from './BoldFirstRun.tsx'
import { BoldRoom } from './BoldRoom.tsx'
import { firstRunDone, firstRunView } from './bold-first-run.ts'
import { useStreamQuery } from '../data/query-client.ts'
import { hadMain, homeQuery } from './home/home-queries.ts'
import { useBoldTeamRoom } from './bold-search-queries.ts'

/** `/b`. A Score that is just being opened, with nothing asked for in the address, begins on Home when there is a main agent. */
export function BoldHome() {
  const { key, search, hash } = useLocation()
  const how = useNavigationType()
  // Asked once, as the page opens: the room writes its own chat into the address before Home has answered. The first address of
  // this window ('default'), or where `/` and other addresses of the kind led; never a link in Score.
  const [opening, setOpening] = useState(
    () => (how === 'REPLACE' || key === 'default') && !search && !hash,
  )
  const { data, status } = useStreamQuery(homeQuery)
  // Said once: a main agent that is chosen meanwhile takes nobody out of the room they are in; nor does an answer after a click.
  if (opening && (how === 'PUSH' || (data && !data.main) || status === 'error')) setOpening(false)
  else if (opening) {
    if (data?.main) return <Navigate to="/b/home" replace />
    // Only a device that knows of a main agent waits for the answer; without one Chats is there at once, as before.
    if (hadMain()) return <Loading />
  }
  return <ChatsHome />
}

const Loading = () => <div className="bold-home-loading" role="status" aria-label="Opening Score" />

/** The team room, or first run until this device has finished it and the room has a lead. */
function ChatsHome() {
  const location = useLocation()
  const forced = new URLSearchParams(location.search).get('first') === 'run'
  // `/b?recipes=1` was the recipe dialog; Workflows is a page now, and old links still land on it.
  const params = new URLSearchParams(location.search)
  const oldRecipesLink = params.get('recipes') === '1'
  params.delete('recipes')
  const team = useBoldTeamRoom()
  const read = firstRunView(
    forced || team.notMade,
    firstRunDone(),
    team.data?.room,
    team.isPending,
    ['with', 'room', 'chat', 'job'].some((name) => params.has(name)),
  )
  // A room that is open stays open while its read is retried after a failure (the query reports pending again then):
  // unmounting it would drop what the person has open in the side panel, such as a run's decision half filled in.
  const [roomShown, setRoomShown] = useState(false)
  const view = read === 'loading' && roomShown ? 'room' : read
  if (view === 'room' && !roomShown) setRoomShown(true)
  if (oldRecipesLink)
    return (
      <Navigate
        to={{
          pathname: '/b/workflows',
          search: params.size ? `?${params}` : '',
          hash: location.hash,
        }}
        replace
      />
    )
  if (view === 'first-run') return <BoldFirstRun />
  if (view === 'loading')
    return <div className="bold-home-loading" role="status" aria-label="Finding the team room" />
  return <BoldRoom />
}
