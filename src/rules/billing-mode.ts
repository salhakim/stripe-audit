/**
 * stripe-audit — billing-mode rule (deep tier).
 *
 * Built per the verify-gate verdict READABLE
 * (the BILLING_MODE readability verify-gate): the rule keys off the REAL
 * `subscription.billing_mode.type` signal ('classic' | 'flexible'), aggregated by
 * the deep fetcher into `subscriptionSummary.byBillingMode` — never off any
 * phantom snapshot version field (the readability audit removed it; a guard test
 * grep-enforces its absence here).
 *
 * `requires: ['subscriptions']` is a deep region, so the rule derives to deep
 * tier: base-mode runs SKIP it (engine `requires-deep`) rather than passing it.
 */
import { defineRule } from '../define-rule'
import type { Rule } from '../types'
import { buildFinding } from './_finding'
import { DOCS } from './_docs'

/**
 * Any subscription still on the 'classic' billing mode. Stripe recommends flexible
 * but keeps classic for backward compatibility and does not require migration
 * (billing-mode.md), so this is advisory: `low`.
 */
export const BILLING_MODE_NOT_MIGRATED: Rule = defineRule({
  id: 'BILLING_MODE_NOT_MIGRATED',
  name: 'Subscriptions not migrated to flexible billing mode',
  severity: 'low',
  category: 'billing',
  requires: ['subscriptions'],
  check: (snapshot) => {
    const summary = snapshot.subscriptionSummary
    // null = region unreadable/denied (deep fetch degraded) — never a finding.
    if (summary === null) return []
    const classicCount = summary.byBillingMode['classic'] ?? 0
    if (classicCount === 0) return []
    return [
      buildFinding(BILLING_MODE_NOT_MIGRATED, {
        title: `${classicCount} subscription${classicCount === 1 ? '' : 's'} still on classic billing mode`,
        description:
          `${classicCount} of ${summary.total} subscriptions ${classicCount === 1 ? 'runs' : 'run'} billing_mode 'classic'. ` +
          `Stripe keeps classic for backward compatibility and recommends flexible, which has more ` +
          `accurate proration and newer features; some of them, such as pausing a subscription, need ` +
          `flexible. Migration is not required.`,
        remediation:
          'Migrate subscriptions with POST /v1/subscriptions/:id/migrate (billing_mode.type=flexible), ' +
          'or from the Dashboard. A regular subscription update cannot change billing_mode, and a ' +
          'migration cannot be reversed, so test proration on one subscription first. Subscriptions ' +
          'with an active schedule can only be migrated through the API.',
        docsUrl: DOCS.billingMode,
        affectedResourceId: null,
        affectedResourceType: 'account',
      }),
    ]
  },
})

/** The billing-mode cluster (deep tier — skipped in base mode). */
export const billingModeRules: Rule[] = [BILLING_MODE_NOT_MIGRATED]
