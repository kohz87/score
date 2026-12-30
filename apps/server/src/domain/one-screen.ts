// An agent has one screen of its own: a browser, a Linux desktop, or none (decision 263).

type Patch<K extends string> = Partial<Record<K | 'desktop', boolean>>

/** Turning one of them on turns the other off. `browser`: what the switch of the browser is called there. */
export function oneScreen<K extends 'screen' | 'browser'>(browser: K, patch: Patch<K>): Patch<K> {
  if (patch.desktop) return { [browser]: false } as Patch<K>
  return (patch[browser] ? { desktop: false } : {}) as Patch<K>
}
