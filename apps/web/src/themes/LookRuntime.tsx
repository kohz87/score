import { useQuery } from '@tanstack/react-query'
import {
  useEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
  useLayoutEffect,
  useRef,
} from 'react'
import type { DataRouter } from 'react-router'
import { applyTheme } from '../data/theme.ts'
import { applyBuiltin, applyCustom, clearLook, isBuiltinTheme, type ColorMode } from './engine.ts'
import { watchWhileCustom } from './guard.ts'
import {
  clearDeviceLook,
  lookStore,
  readCachedLayout,
  writeDeviceOverride,
  writeLookCache,
} from './look-store.ts'
import { DEFAULT_LAYOUT, layoutFromCache, setLayout } from './layout.ts'
import { themeDetailQuery } from './queries.ts'
import { useLook } from './use-look.ts'
import { packs } from '../styles/packs.ts'
import './look.css'

// The layout of the last applied theme, before the first render: the menu and the Now cards start where they were.
try {
  setLayout(layoutFromCache(readCachedLayout()))
} catch {
  // No window (tests of other modules): the Score default.
}

function systemMode(): ColorMode {
  try {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  } catch {
    return 'light'
  }
}

function useResolvedMode(choice: 'light' | 'dark' | 'system'): ColorMode {
  const [system, setSystem] = useState<ColorMode>(systemMode)
  useEffect(() => {
    if (choice !== 'system') return
    let query: MediaQueryList
    try {
      query = window.matchMedia('(prefers-color-scheme: dark)')
    } catch {
      return
    }
    const update = () => setSystem(query.matches ? 'dark' : 'light')
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [choice])
  return choice === 'system' ? system : choice
}

/** Keyboard escape hatch: Ctrl+Shift+0 resets the look on this device, from any page. */
function useResetShortcut() {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (
        event.ctrlKey &&
        event.shiftKey &&
        (event.code === 'Digit0' || event.code === 'Numpad0')
      ) {
        event.preventDefault()
        clearDeviceLook()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])
}

/**
 * Applies the look: the shared theme, or this device's own, never in safe mode. A theme that fails to load, throws
 * while it is applied or damages a protected surface is skipped and the banner says so. Renders the banners.
 */
export function LookRuntime({ router }: { router?: DataRouter }) {
  const look = useLook()
  useResetShortcut()
  const id = look.effectiveId
  const custom = id !== null && !isBuiltinTheme(id)
  const detail = useQuery({ ...themeDetailQuery(id ?? 'score'), enabled: custom })
  const mode = useResolvedMode(look.mode)
  // Colour mode: this device's choice, else the shared one.
  useEffect(() => {
    applyTheme(look.mode)
  }, [look.mode])

  // Decisions are vetted whenever the page wears a custom theme (html[data-look='custom']), from the first moment: the
  // boot script's cached look is on the page before the theme list or the theme has arrived (L1).
  useEffect(
    () =>
      watchWhileCustom((_what, refused) => {
        // Sticky on this device: reloading must not bring the same theme straight back.
        clearLook()
        applyBuiltin('score')
        setLayout(DEFAULT_LAYOUT)
        writeLookCache(null)
        writeDeviceOverride('score')
        lookStore.setFailure(
          refused
            ? 'Score switched your theme off because it hid part of an approval or a security screen. Nothing was sent. Look at it again and try once more.'
            : 'Score switched your theme off because it hid part of an approval or a security screen.',
        )
      }),
    [],
  )

  useEffect(() => {
    // The shared theme isn't known yet: the boot cache's look (attributes, token sheet, layout) stays until it is.
    if (look.loading && !look.safe) return
    if (look.safe || id === null) {
      applyBuiltin('score')
      setLayout(DEFAULT_LAYOUT)
      return
    }
    if (!custom) {
      applyBuiltin(id)
      setLayout(DEFAULT_LAYOUT)
      const pack = packs.find((item) => item.id === id) ?? packs[0]
      writeLookCache({
        id,
        attributes: {
          'data-pack': pack.id,
          'data-layout': pack.layout,
          'data-density': pack.density,
        },
        css: '',
      })
      return
    }
    if (detail.isPending) return // the boot cache keeps the last look until the theme arrives
    if (detail.isError || !detail.data) {
      applyBuiltin('score')
      setLayout(DEFAULT_LAYOUT)
      writeLookCache(null)
      lookStore.setFailure('Your theme couldn’t be loaded, so Score is showing its own look.')
      return
    }
    try {
      const applied = applyCustom(
        { id, manifest: detail.data.manifest, css: detail.data.css, etag: detail.data.etag },
        mode,
      )
      writeLookCache({ id, ...applied.cache })
      setLayout(applied.layout)
      lookStore.setFailure(null)
    } catch {
      applyBuiltin('score')
      setLayout(DEFAULT_LAYOUT)
      writeLookCache(null)
      lookStore.setFailure('Your theme couldn’t be applied, so Score is showing its own look.')
    }
  }, [look.safe, look.loading, id, custom, detail.isPending, detail.isError, detail.data, mode])

  return <LookBanner router={router} safe={look.safe} failure={look.failure} />
}

function LookBanner({
  router,
  safe,
  failure,
}: {
  router?: DataRouter
  safe: boolean
  failure: string | null
}): ReactNode {
  const path = useSyncExternalStore(
    (notify) => router?.subscribe(notify) ?? (() => undefined),
    () => router?.state.location.pathname ?? window.location.pathname,
    () => '/',
  )
  const shown = safe || failure !== null
  const banner = useRef<HTMLDivElement>(null)
  // The new shell ends above the banner (bold/bold-fit.css). Its text wraps, so its height is measured; its distance
  // from the bottom is the stylesheet's (`--look-banner-bottom`), which changes without anything here noticing.
  useLayoutEffect(() => {
    const element = banner.current
    if (!element) return
    const root = element.ownerDocument.documentElement
    const measure = () =>
      root.style.setProperty('--look-banner-height', `${element.offsetHeight}px`)
    measure()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    observer?.observe(element)
    return () => {
      observer?.disconnect()
      root.style.removeProperty('--look-banner-height')
    }
  }, [shown])
  if (!shown) return null
  // The way back leads to the Look settings of the shell the person is in (11.9d).
  const lookPath = path === '/b' || path.startsWith('/b/') ? '/b/settings/look' : '/settings/look'
  return (
    <div ref={banner} className="look-banner" role="status" data-protected="flex">
      <span>{safe ? 'Safe look: your theme is off for this visit' : failure}</span>
      <a
        href={lookPath}
        onClick={(event) => {
          if (!router) return
          event.preventDefault()
          void router.navigate(lookPath)
        }}
      >
        Settings › Look
      </a>
    </div>
  )
}
