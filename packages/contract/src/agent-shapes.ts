import { z } from 'zod'

/** The shapes an agent's face can have. */
export const ShapeSchema = z.enum([
  'circle-dot',
  'triangle',
  'diamond',
  'square',
  'hexagon',
  'star',
  'pill',
  'cross',
  // PLAN 10.2 (owner 2026-10-19: "various shape like cloud, cylinder etc, so there's a lot more options").
  'cloud',
  'cylinder',
  'heart',
  'drop',
  'bolt',
  'moon',
  'leaf',
  'blob',
  'shield',
  'octagon',
  'bubble',
  'gem',
  // 2.2.0 (owner 2026-10-26, the "agents with eyes" mock-up): its two shapes Score lacked.
  'ball',
  'flower',
])
export type Shape = z.infer<typeof ShapeSchema>
