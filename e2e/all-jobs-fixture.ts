import type { Route } from '@playwright/test'

type RealAnswer = { asOfSeq?: number; rooms?: string[]; items?: { roomId: string }[] }

/** `GET /api/jobs` as the server answers it, with the jobs of the rooms that a spec made up in place of or beside its own. */
export async function fulfillAllJobs(route: Route, made: Record<string, unknown[]>) {
  const real = (await route
    .fetch()
    .then((response) => response.json())
    // The page asks again after each reconnection: at the end of a test it can be gone before the server answers.
    .catch(() => null)) as RealAnswer | null
  if (!real) return route.abort().catch(() => undefined)
  const others = (real.rooms ?? []).filter((id) => !made[id])
  await route.fulfill({
    json: {
      asOfSeq: real.asOfSeq ?? 0,
      rooms: [...others, ...Object.keys(made)],
      items: [
        ...(real.items ?? []).filter(({ roomId }) => others.includes(roomId)),
        ...Object.values(made).flat(),
      ],
    },
  })
}
