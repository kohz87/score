import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'

/**
 * RT.U1-30: whether the bell's panel is open. It belongs to the page it was opened over: another page closes it. `?needs`
 * (where /b/needs-you leads, App.tsx) opens it and leaves the address.
 */
export function useNeedsPanel() {
  const { pathname, search, hash, state } = useLocation()
  const navigate = useNavigate()
  const bell = useRef<HTMLButtonElement>(null)
  const [openAt, setOpenAt] = useState<string | null>(null)
  const asked = new URLSearchParams(search).has('needs')
  if (asked && openAt !== pathname) setOpenAt(pathname)
  else if (openAt !== null && openAt !== pathname) setOpenAt(null)
  useEffect(() => {
    if (!asked) return
    const params = new URLSearchParams(search)
    params.delete('needs')
    void navigate({ pathname, search: params.toString(), hash }, { replace: true, state })
  }, [asked, navigate, pathname, search, hash, state])
  const open = openAt === pathname
  const close = useCallback(() => setOpenAt(null), [])
  const toggle = useCallback(() => setOpenAt(open ? null : pathname), [open, pathname])
  return { open, close, toggle, bell }
}
