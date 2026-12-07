import { render } from '@testing-library/react'
import { ShapeSchema, type Shape } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { AgentGlyph, agentTint } from './AgentGlyph.tsx'
import { drawnShape, shapeName } from './agent-shapes.ts'

// EG.8: an agent is never identified by colour alone: every glyph draws a body and sets its colour.
const COLOURS = ['#6B4EFF', '#19C39A', '#FFB61E', '#FF6B8A', '#000000', '#FFFFFF', '#123456']
const agent = (shape: Shape, color: string) => ({
  id: 'lead',
  name: 'lead',
  style: { color, shape },
})

test('every stored shape name x every colour x bare/tile draws at least one body element and sets its colour (exhaustive)', () => {
  for (const shape of ShapeSchema.options)
    for (const color of COLOURS)
      for (const bare of [true, false]) {
        const { container, unmount } = render(
          <AgentGlyph agent={agent(shape, color)} bare={bare} />,
        )
        const root = container.firstElementChild as HTMLElement
        expect(root.getAttribute('data-protected'), `${shape} ${color}`).toBe('inline-flex')
        expect(root.style.getPropertyValue('--glyph-color').toUpperCase()).toBe(color)
        expect(container.querySelectorAll('.agent-glyph__solid').length).toBeGreaterThan(0)
        unmount()
      }
})

test('a meaningful glyph is an image named after the agent, and a decorative one is hidden from assistive tech (never both, never neither)', () => {
  for (const shape of ShapeSchema.options)
    for (const decorative of [true, false]) {
      const { container, unmount } = render(
        <AgentGlyph agent={agent(shape, '#6B4EFF')} decorative={decorative} describeShape />,
      )
      const root = container.firstElementChild as HTMLElement
      if (decorative) {
        expect(root.getAttribute('aria-hidden')).toBe('true')
        expect(root.getAttribute('role')).toBeNull()
      } else {
        expect(root.getAttribute('role')).toBe('img')
        expect(root.getAttribute('aria-hidden')).toBeNull()
        expect(root.getAttribute('aria-label')).toBe(`lead, ${shapeName(shape)}`)
      }
      unmount()
    }
})

test('the spoken shape word names the drawn body, so two shapes drawn alike are announced alike (exhaustive over the 22 names)', () => {
  for (const a of ShapeSchema.options)
    for (const b of ShapeSchema.options)
      expect(drawnShape(a) === drawnShape(b)).toBe(shapeName(a) === shapeName(b))
})

test('agentTint is a valid six-digit hex that is never darker than its colour in any channel (exhaustive over the grey ramp and each primary)', () => {
  const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
  const hex = (r: number, g: number, b: number) =>
    `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`
  const colours: string[] = []
  for (let v = 0; v < 256; v++) colours.push(hex(v, v, v), hex(v, 0, 0), hex(0, v, 0), hex(0, 0, v))
  for (const color of colours) {
    const tint = agentTint(color)
    expect(tint, color).toMatch(/^#[0-9A-F]{6}$/)
    const original = channels(color)
    channels(tint).forEach((value, i) => expect(value).toBeGreaterThanOrEqual(original[i]!))
  }
})

test('agentTint holds for any colour (property-tested)', () => {
  fc.assert(
    fc.property(fc.integer({ min: 0, max: 0xffffff }), (value) => {
      const color = `#${value.toString(16).padStart(6, '0')}`
      const tint = agentTint(color)
      expect(tint).toMatch(/^#[0-9A-F]{6}$/)
      for (const i of [1, 3, 5])
        expect(parseInt(tint.slice(i, i + 2), 16)).toBeGreaterThanOrEqual(
          parseInt(color.slice(i, i + 2), 16),
        )
    }),
    { numRuns: 500 },
  )
})

test('agentTint rejects anything but a six-digit hex colour', () => {
  for (const bad of ['', '#fff', 'red', '#12345', '#1234567', '6B4EFF', '#GGGGGG', 'rgb(0,0,0)'])
    expect(() => agentTint(bad), bad).toThrow(TypeError)
})
