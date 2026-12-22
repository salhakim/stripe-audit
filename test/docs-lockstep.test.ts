import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { deepRules } from '../src/rules/index'
import { DEEP_SCOPE_PARAMS } from '../src/deep-link'

/**
 * Docs that claim lockstep with the registry must BE in lockstep mechanically.
 * docs/rules.md's rule sections are generated (scripts/gen-rule-docs.mjs, gated by
 * `npm run check:docs`); these guards cover what is still written by hand:
 *
 * 1. Every deep rule appears in docs/scopes-reference.md, the permissions page.
 * 2. Every deep scope a shipped deep rule `requires` has a dashboard permission
 *    name in DEEP_SCOPE_PARAMS — otherwise the missing-scope notice and the
 *    onboarding checklist silently omit the permission and users build keys
 *    that permanently skip the rule.
 */

const BASE_REGIONS = new Set([
  'account',
  'webhook_endpoints',
  'products',
  'prices',
  'billing_portal',
  'tax',
])

describe('docs ↔ registry lockstep', () => {
  it('every deep rule id appears in docs/scopes-reference.md', () => {
    const text = readFileSync(new URL('../docs/scopes-reference.md', import.meta.url), 'utf8')
    for (const rule of deepRules) {
      expect(text, `docs/scopes-reference.md missing deep rule ${rule.id}`).toContain(rule.id)
    }
  })
})

describe('DEEP_SCOPE_PARAMS ↔ deep-rule requires lockstep', () => {
  it('every deep scope a shipped deep rule requires maps to a dashboard permission name', () => {
    const deepScopesRequired = new Set(
      deepRules.flatMap((rule) => rule.requires).filter((scope) => !BASE_REGIONS.has(scope)),
    )
    for (const scope of deepScopesRequired) {
      expect(
        Object.hasOwn(DEEP_SCOPE_PARAMS, scope),
        `DEEP_SCOPE_PARAMS missing '${scope}' — the missing-scope notice and onboarding checklist would omit it`,
      ).toBe(true)
    }
    expect(deepScopesRequired.size).toBeGreaterThan(0)
  })
})
