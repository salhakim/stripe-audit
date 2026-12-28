/**
 * stripe-audit — explain one rule: the registry facts plus the catalog text.
 *
 * Shared by `--explain`, `--list-rules --output json`, the MCP `explain_rule`
 * tool and the generated docs, so every surface says the same thing.
 */
import type { Rule, RuleScope } from '../types'
import { isDeepRule } from '../engine'
import { describePermission } from '../deep-link'
import { RULE_DOCS } from './catalog'
import { DROPPED_RULES, type DroppedRule } from './dropped'

/**
 * The restricted-key permission (Dashboard name) that reads each region. Radar is
 * never read, so it has none. Typed over every `RuleScope`, so a new region cannot
 * ship without one.
 */
export const SCOPE_PERMISSION: Readonly<Record<RuleScope, string | null>> = {
  account: 'Account',
  webhook_endpoints: 'Webhook Endpoints',
  products: 'Products',
  prices: 'Prices',
  billing_portal: 'Customer Portal',
  tax: 'Tax',
  subscriptions: 'Subscriptions',
  radar: null,
  meters: 'Billing Meters',
  event_destinations: 'Webhook Endpoints',
  coupons: 'Coupons',
  events: 'Events',
}

/** Everything known about one active rule. */
export interface RuleExplanation {
  id: string
  name: string
  severity: Rule['severity']
  category: Rule['category']
  /** `deep` rules run only under `--deep`. */
  scope: 'base' | 'deep'
  /** The regions the rule reads. */
  requires: RuleScope[]
  /** Read permissions the key needs for this rule, e.g. `Prices (plan_read)`. */
  permissions: string[]
  /** Catalog text; absent for a plugin rule that ships none. */
  what?: string
  why?: string
  fix?: string
  docsUrl?: string
}

/** The read permissions a rule needs, deduplicated, in `requires` order. */
export function rulePermissions(rule: Pick<Rule, 'requires'>): string[] {
  const names = rule.requires
    .map((scope) => SCOPE_PERMISSION[scope])
    .filter((name): name is string => name !== null)
  return [...new Set(names)].map(describePermission)
}

/** Explain an active rule. */
export function explainRule(rule: Rule): RuleExplanation {
  const doc = RULE_DOCS[rule.id]
  return {
    id: rule.id,
    name: rule.name,
    severity: rule.severity,
    category: rule.category,
    scope: isDeepRule(rule) ? 'deep' : 'base',
    requires: [...rule.requires],
    permissions: rulePermissions(rule),
    ...(doc ? { what: doc.what, why: doc.why, fix: doc.fix, docsUrl: doc.docsUrl } : {}),
  }
}

/** Find a rule by id among `rules`, then among the dropped rules. Case-insensitive. */
export function findRule(
  id: string,
  rules: readonly Rule[],
): { kind: 'active'; rule: Rule } | { kind: 'dropped'; rule: DroppedRule } | null {
  const wanted = id.trim().toUpperCase()
  const active = rules.find((r) => r.id.toUpperCase() === wanted)
  if (active) return { kind: 'active', rule: active }
  const dropped = DROPPED_RULES.find((d) => d.id === wanted)
  return dropped ? { kind: 'dropped', rule: dropped } : null
}

/** Plain-text rendering of an explanation, for the terminal. */
export function formatExplanation(e: RuleExplanation): string {
  const lines = [
    `${e.id} — ${e.name}`,
    `${e.severity} · ${e.category} · ${e.scope}${e.scope === 'deep' ? ' (runs only with --deep)' : ''}`,
    `Needs read access to: ${e.permissions.length > 0 ? e.permissions.join(', ') : 'nothing beyond the key itself'}`,
  ]
  if (e.what) lines.push('', `What it checks: ${e.what}`)
  if (e.why) lines.push('', `Why it matters: ${e.why}`)
  if (e.fix) lines.push('', `How to fix: ${e.fix}`)
  if (e.docsUrl) lines.push('', `Stripe docs: ${e.docsUrl}`)
  if (!e.what) lines.push('', 'No catalog text for this rule (a plugin rule documents itself).')
  return lines.join('\n')
}

/** Plain-text rendering of a dropped rule. */
export function formatDropped(d: DroppedRule): string {
  const lines = [
    `${d.id} — not built (${d.category})`,
    '',
    `Why not: ${d.reason}`,
    `Evidence: ${d.evidence}`,
  ]
  if (d.revisitCondition) lines.push(`Would be revisited if: ${d.revisitCondition}`)
  return lines.join('\n')
}
