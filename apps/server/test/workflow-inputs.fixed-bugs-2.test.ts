import fc from 'fast-check'
import { expect, test } from 'vitest'
import { validateInputs } from '../src/domain/workflows/runs.ts'
import { renderAgentPayload } from '../src/domain/workflows/payload.ts'
import type { WorkflowDefinition } from '@score/contract'

// S2-010 18c54d18: names people choose ("constructor", "toString", "__proto__") are not inherited properties.

// Input names are lowercase identifiers, so "constructor" is the inherited name a person can actually choose.
const INHERITED = ['constructor']

const versionWith = (name: string, required: boolean) =>
  ({
    definition: { inputs: [{ name, label: 'Field', required, maxChars: 20 }] },
  }) as unknown as Parameters<typeof validateInputs>[0]

test('a required input named like an inherited property is reported missing when omitted', () => {
  fc.assert(
    fc.property(fc.constantFrom(...INHERITED), (name) => {
      expect(() => validateInputs(versionWith(name, true), {})).toThrow(/Field is required/)
      expect(() =>
        validateInputs(versionWith(name, true), Object.fromEntries([[name, 'x']])),
      ).not.toThrow()
    }),
  )
})

test('an omitted input named like an inherited property renders its default, never the inherited value', () => {
  fc.assert(
    fc.property(
      fc.constantFrom(...INHERITED),
      fc.stringMatching(/^[a-z]{1,8}$/),
      (name, fallback) => {
        const def = {
          nodes: [
            {
              id: 'a',
              kind: 'agent',
              agentId: 'builder',
              retries: 0,
              instruction: `Note: {{inputs.${name}|default:"${fallback}"}}`,
            },
          ],
          edges: [],
          inputs: [],
        } as unknown as WorkflowDefinition
        const result = renderAgentPayload({
          runId: 'r',
          nodeId: 'a',
          def,
          inputs: {},
          nodes: new Map(),
        })
        expect(result.ok).toBe(true)
        if (result.ok) {
          expect(result.text).toContain(`Note: ${fallback}`)
          expect(result.text).not.toContain('function')
          expect(result.text).not.toContain('[object')
        }
      },
    ),
  )
})
