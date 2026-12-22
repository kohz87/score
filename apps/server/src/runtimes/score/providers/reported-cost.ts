import { z } from 'zod'
import type { Preset } from '../presets.ts'

// What a vendor says a call cost. (unverified) All three fields: written from the design, not from a recorded reply.

/** Nothing of xAI or NanoGPT counts until the owner's recorded replies confirm the field and its unit. */
const VERIFIED: Readonly<Record<'xai' | 'nanogpt', boolean>> = { xai: false, nanogpt: false }

const usd = z.number().nonnegative()
const OpenRouter = z.object({
  cost: usd,
  // With the person's own key at the vendor, `cost` is only OpenRouter's fee.
  is_byok: z.literal(false).nullish(),
})
const Xai = z.object({ cost_in_usd_ticks: usd })
const XAI_TICKS_PER_USD = 1e10
export const NANOGPT_FIELD = 'x_nanogpt_pricing'
const NanoGpt = z.object({
  [NANOGPT_FIELD]: z.object({ cost: usd, currency: z.literal('USD') }),
})

/** `usage` is the vendor's usage object, `extra` what else of the reply was kept. Null: it doesn't say, or not in USD. */
export function reportedUsd(
  field: Preset['costField'],
  reply: { usage: unknown; extra: unknown },
  verified: Readonly<Record<'xai' | 'nanogpt', boolean>> = VERIFIED,
): number | null {
  switch (field) {
    case null:
      return null
    case 'openrouter':
      return OpenRouter.safeParse(reply.usage).data?.cost ?? null
    case 'xai': {
      const ticks = verified.xai ? Xai.safeParse(reply.usage).data?.cost_in_usd_ticks : undefined
      return ticks === undefined ? null : ticks / XAI_TICKS_PER_USD
    }
    case 'nanogpt':
      return verified.nanogpt
        ? (NanoGpt.safeParse(reply.extra).data?.[NANOGPT_FIELD].cost ?? null)
        : null
  }
}
