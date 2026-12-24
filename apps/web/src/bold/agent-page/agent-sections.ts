/** The sections of the agent page, in order. The first two stand side by side at the top; the row of links has the rest. */
export const AGENT_SECTIONS = [
  { id: 'agent-personality', label: 'Profile' },
  { id: 'agent-model', label: 'Runs on' },
  { id: 'agent-safety', label: 'Safety' },
  { id: 'agent-section-tools', label: 'Tools' },
  { id: 'agent-memory-skills', label: 'Memory and skills' },
  { id: 'agent-work', label: 'Work' },
] as const

export type AgentSectionId = (typeof AGENT_SECTIONS)[number]['id']

const BELOW = AGENT_SECTIONS.filter(({ id }) => id !== 'agent-personality' && id !== 'agent-model')
/** A turned-off engine (RT.E1) takes no turn: there is no safety or memory setting to jump to. */
const TURNED_OFF = BELOW.filter(({ id }) => id !== 'agent-safety' && id !== 'agent-memory-skills')

/**
 * The same array each call, so the row's observer is not rebuilt on every render. Every other agent has every section:
 * one its engine lacks says so in a line (engine-sections.ts).
 */
export function linkedSections(turnedOff = false) {
  return turnedOff ? TURNED_OFF : BELOW
}

/**
 * Links made before the tidy-up point at cards that now sit inside a section or open from a summary. `open` names
 * the card to open in place; `section` is where to scroll when it is not on the page yet.
 */
export const HASH_TARGETS: Record<
  string,
  { section: AgentSectionId | 'agent-overview'; open?: string }
> = {
  'agent-memory': { section: 'agent-memory-skills', open: 'memory' },
  'agent-skills': { section: 'agent-memory-skills', open: 'skills' },
  'agent-plugins': { section: 'agent-section-tools', open: 'plugins' },
  'agent-subagents': { section: 'agent-model', open: 'subagents' },
  'agent-workspace': { section: 'agent-work' },
  'agent-files': { section: 'agent-work' },
  'agent-history': { section: 'agent-work', open: 'runs' },
  // The repeating jobs card moved to Workflows (decisions 183, 190); the old link lands on Work.
  'agent-routines': { section: 'agent-work' },
  'agent-todo': { section: 'agent-work', open: 'todo' },
  'agent-asks': { section: 'agent-safety', open: 'asks' },
  'agent-where': { section: 'agent-safety', open: 'where' },
  'agent-goes-ahead': { section: 'agent-safety', open: 'goes-ahead' },
  'agent-permissions': { section: 'agent-safety', open: 'never' },
  'agent-channels': { section: 'agent-section-tools', open: 'channels' },
  'agent-screen': { section: 'agent-section-tools' },
  'agent-score-access': { section: 'agent-section-tools', open: 'score-access' },
  // Name, role and look are in the ⋯ menu, and Remove is there and in the row of links.
  'agent-details': { section: 'agent-overview' },
  'agent-appearance': { section: 'agent-overview' },
  'agent-delete': { section: 'agent-overview' },
}

export function hashTarget(hash: string): { id: string; open?: string } | null {
  const id = hash.replace(/^#/, '')
  if (!id.startsWith('agent-')) return null
  const target = HASH_TARGETS[id]
  return target ? { id, open: target.open } : { id }
}

/** Scrolls to an element when the browser can (jsdom cannot). */
export function scrollToId(id: string): boolean {
  const element = document.getElementById(id)
  if (!element) return false
  element.scrollIntoView?.({ block: 'start' })
  return true
}

/** Scrolls to the card, else to the section that holds it. */
export function scrollToTarget(id: string): void {
  if (scrollToId(id)) return
  // A workspace link lands on the Files panel when it is open.
  if ((id === 'agent-workspace' || id === 'agent-files') && scrollToId('agent-files')) return
  const target = HASH_TARGETS[id]
  if (target) scrollToId(target.section)
}

const SETTLES_MS = 5000
const TAKES_OVER = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const

/**
 * Scrolls to where a link points, and again when what stands above it loads later and grows: the page may still be too
 * short to scroll at all. It leaves the page alone as soon as the person does something, and after a few seconds.
 */
export function goToTarget(id: string): () => void {
  const timers = [window.setTimeout(() => scrollToTarget(id), 0)]
  if (typeof ResizeObserver === 'undefined') return () => window.clearTimeout(timers[0])
  const observer = new ResizeObserver(() => scrollToTarget(id))
  const stop = () => {
    observer.disconnect()
    timers.forEach((timer) => window.clearTimeout(timer))
    for (const name of TAKES_OVER) window.removeEventListener(name, stop, true)
  }
  observer.observe(document.body)
  for (const name of TAKES_OVER) window.addEventListener(name, stop, true)
  timers.push(window.setTimeout(stop, SETTLES_MS))
  return stop
}
