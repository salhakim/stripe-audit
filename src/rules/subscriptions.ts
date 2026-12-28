/**
 * stripe-audit — subscription-health rule cluster (deep tier).
 *
 * Every rule here lints the subscription FLEET rather than any single
 * subscription: they read the bounded `subscriptionSummary` aggregates, never a
 * per-subscription list, so a large fleet stays cheap (same discipline as
 * `billing-mode.ts`). `requires: ['subscriptions']` is a deep region, so every
 * rule derives to deep tier: base-mode runs SKIP them rather than pass them.
 *
 * TRIAL_WITHOUT_PAYMENT_COLLECTION was built per the verify-gate verdict READABLE
 * (the TRIAL_END_BEHAVIOR readability verify-gate): the trial payment-collection
 * setting IS readable — `trial_settings.end_behavior.missing_payment_method` is a
 * plain enum on the subscription object the deep fetcher already lists. The rule
 * was previously in `src/rules/dropped.ts` claiming the opposite; the catalog
 * re-grounding pass corrected that verdict against the cached schema reference
 * and promoted it.
 */
import { defineRule } from '../define-rule'
import type { Rule } from '../types'
import { buildFinding } from './_finding'
import { DOCS } from './_docs'

/**
 * Trials with no subscription-level payment method, configured to end WITHOUT
 * raising an invoice when none is provided — the subscription is silently canceled
 * or paused instead, so the revenue is never even attempted. Trials that already
 * carry a payment method are not counted (the fetcher excludes them). The
 * customer-level default payment method is not visible to the audit, so the text
 * says a counted trial may still be covered by one.
 */
export const TRIAL_WITHOUT_PAYMENT_COLLECTION: Rule = defineRule({
  id: 'TRIAL_WITHOUT_PAYMENT_COLLECTION',
  name: 'Trials end without collecting payment',
  severity: 'medium',
  category: 'billing',
  requires: ['subscriptions'],
  check: (snapshot) => {
    const summary = snapshot.subscriptionSummary
    // null = region unreadable/denied (deep fetch degraded) — never a finding.
    if (summary === null) return []
    const cancelCount = summary.byTrialEndBehavior['cancel'] ?? 0
    const pauseCount = summary.byTrialEndBehavior['pause'] ?? 0
    const atRisk = cancelCount + pauseCount
    // 'create_invoice' (and an unset trial_settings, which buckets there) raises a
    // collectible invoice — that is the healthy path, so it never fires.
    if (atRisk === 0) return []
    // Named locals rather than inline ternaries: the description template stays
    // readable, and the copy is the user-facing half of the finding.
    const breakdown = [
      cancelCount > 0 ? `${cancelCount} set to 'cancel'` : null,
      pauseCount > 0 ? `${pauseCount} set to 'pause'` : null,
    ]
      .filter((part): part is string => part !== null)
      .join(' and ')
    let outcome: string
    if (cancelCount > 0 && pauseCount > 0) {
      outcome = 'cancels or pauses'
    } else if (cancelCount > 0) {
      outcome = 'cancels'
    } else {
      outcome = 'pauses'
    }
    const one = atRisk === 1
    return [
      buildFinding(TRIAL_WITHOUT_PAYMENT_COLLECTION, {
        title: `${atRisk} trialing subscription${one ? '' : 's'} with no payment method will end without an invoice`,
        description:
          `${atRisk} of ${summary.total} subscriptions ${one ? 'is' : 'are'} trialing with no payment ` +
          `method on the subscription and trial_settings.end_behavior.missing_payment_method ${breakdown}. ` +
          `If ${one ? 'that trial ends' : 'those trials end'} with no payment method, Stripe ${outcome} the ` +
          `subscription instead of raising an invoice — the conversion is lost silently, with no failed ` +
          `payment, no dunning, and nothing in revenue recovery to retry. The audit cannot see the ` +
          `customer's own default payment method, which Stripe also uses, so some of these may be covered.`,
        remediation:
          "Set trial_settings.end_behavior.missing_payment_method to 'create_invoice' so the trial ends " +
          'with a collectible invoice and enters dunning, or require a payment method up front (Checkout ' +
          'or a SetupIntent at trial signup) so the trial can convert automatically.',
        docsUrl: DOCS.subscriptions,
        affectedResourceId: null,
        affectedResourceType: 'account',
      }),
    ]
  },
})

/**
 * Subscriptions sitting in `past_due` / `unpaid` — billed, unpaid, and still
 * counted as customers. Reads the `byStatus` aggregate the deep fetcher has
 * always computed, zod-validated, and fixtured while no rule read it: the same
 * fetched-but-unlinted gap that `coupon.amount_off` sat in before
 * HIGH_AMOUNT_COUPON shipped. When hunting for the next one, grep the snapshot
 * schema for fields with no rule reader.
 */
export const SUBSCRIPTIONS_PAST_DUE_ACCUMULATING: Rule = defineRule({
  id: 'SUBSCRIPTIONS_PAST_DUE_ACCUMULATING',
  name: 'Subscriptions accumulating in past_due or unpaid',
  severity: 'low',
  category: 'billing',
  requires: ['subscriptions'],
  check: (snapshot) => {
    const summary = snapshot.subscriptionSummary
    // null = region unreadable/denied (deep fetch degraded) — never a finding.
    if (summary === null) return []
    const pastDue = summary.byStatus['past_due'] ?? 0
    const unpaid = summary.byStatus['unpaid'] ?? 0
    const stuck = pastDue + unpaid
    if (stuck === 0) return []
    const breakdown = [
      pastDue > 0 ? `${pastDue} past_due` : null,
      unpaid > 0 ? `${unpaid} unpaid` : null,
    ]
      .filter((part): part is string => part !== null)
      .join(' and ')
    return [
      buildFinding(SUBSCRIPTIONS_PAST_DUE_ACCUMULATING, {
        title: `${stuck} subscription${stuck === 1 ? '' : 's'} ${stuck === 1 ? 'is' : 'are'} past_due or unpaid`,
        // DELIBERATELY ADVISORY: past_due/unpaid is an operational STATE, not proof
        // of a misconfiguration — a healthy account running dunning always carries
        // some. The audit also cannot check whether retries are configured, because
        // the retry policy is Dashboard-only and therefore unreadable (see
        // SMART_RETRIES_DISABLED in src/rules/dropped.ts). So the finding reports the
        // exposure and points at the setting to verify; it never asserts a fault.
        description:
          `${breakdown} of ${summary.total} subscriptions are in a failed-payment state. Stripe moves a ` +
          `subscription to past_due when a payment is required but cannot be collected, then — once the ` +
          `retry attempts are exhausted — to canceled or unpaid depending on your subscription ` +
          `settings. An unpaid subscription stops attempting invoices entirely, so its balance is ` +
          `revenue already earned and no longer being collected. This is a state, not proof of a ` +
          `misconfiguration: some past_due is normal while dunning runs. The retry policy itself is ` +
          `Dashboard-only and not readable by this audit, so verify it rather than assume it is wired.`,
        remediation:
          'Check Billing > Revenue recovery > Retries in the Dashboard: confirm Smart Retries (or a ' +
          'custom schedule) is enabled, that failed-payment emails are on, and that the end-of-retry ' +
          'behavior (cancel / mark unpaid / leave past_due) matches your intent. Enable the customer ' +
          'portal payment-method update so customers can self-serve a fix.',
        docsUrl: DOCS.revenueRecovery,
        affectedResourceId: null,
        affectedResourceType: 'account',
      }),
    ]
  },
})

/**
 * Subscriptions with payment collection paused — active on paper, billing
 * nothing. Uniquely invisible: Stripe leaves `status` unchanged while collection
 * is paused, so neither `byStatus` nor a Dashboard status filter can reveal it
 * (the PAUSE_COLLECTION readability verify-gate).
 */
export const SUBSCRIPTION_COLLECTION_PAUSED: Rule = defineRule({
  id: 'SUBSCRIPTION_COLLECTION_PAUSED',
  name: 'Subscriptions with payment collection paused',
  severity: 'medium',
  category: 'billing',
  requires: ['subscriptions'],
  check: (snapshot) => {
    const summary = snapshot.subscriptionSummary
    // null = region unreadable/denied (deep fetch degraded) — never a finding.
    if (summary === null) return []
    const paused = summary.pausedCollectionCount
    if (paused === 0) return []
    const indefinite = summary.pausedIndefinitelyCount
    // Named local rather than repeating the comparison inline — same idiom as
    // TRIAL_WITHOUT_PAYMENT_COLLECTION above.
    const one = paused === 1
    return [
      buildFinding(SUBSCRIPTION_COLLECTION_PAUSED, {
        title: `${paused} subscription${one ? '' : 's'} ${one ? 'has' : 'have'} payment collection paused`,
        description:
          `${paused} of ${summary.total} subscriptions ${one ? 'carries' : 'carry'} pause_collection, so ` +
          `Stripe is not collecting payment on ${one ? 'it' : 'them'} — while the subscription status stays ` +
          `unchanged and the customer keeps access. (This is not the separate 'paused' status, which stops ` +
          `invoices too.) No status filter shows it. ` +
          (indefinite > 0
            ? `${indefinite} of them ${indefinite === 1 ? 'has' : 'have'} no resumes_at date, so collection ` +
              `stays off until someone unsets it by hand.`
            : `All of them have a resumes_at date, so collection restarts on its own.`),
        remediation:
          'Review each paused subscription: confirm the pause is still intentional and that it has a ' +
          'resumes_at date rather than running open-ended. Resume collection by updating the ' +
          'subscription with pause_collection unset.',
        docsUrl: DOCS.pauseCollection,
        affectedResourceId: null,
        affectedResourceType: 'account',
      }),
    ]
  },
})

/** Plain-language labels for `status_details.paused.subscription.type`. */
const PAUSE_REASONS: Readonly<Record<string, string>> = {
  final_payment_failure: 'payment retries ran out',
  first_payment_failure: 'the first renewal payment failed',
  trial_end_without_payment_method: 'a trial ended with no payment method',
  pause_requested: 'someone paused it',
  system: 'Stripe paused it',
}

/**
 * Subscriptions in the `paused` STATUS: no billing period advances and no invoice is
 * generated until they resume. Advisory for the same reason as
 * SUBSCRIPTIONS_PAST_DUE_ACCUMULATING — a pause is often deliberate
 * (the SUBSCRIPTION_PAUSED readability verify-gate).
 */
export const SUBSCRIPTIONS_PAUSED: Rule = defineRule({
  id: 'SUBSCRIPTIONS_PAUSED',
  name: 'Subscriptions paused and not invoicing',
  severity: 'low',
  category: 'billing',
  requires: ['subscriptions'],
  check: (snapshot) => {
    const summary = snapshot.subscriptionSummary
    // null = region unreadable/denied (deep fetch degraded) — never a finding.
    if (summary === null) return []
    const paused = summary.byStatus['paused'] ?? 0
    if (paused === 0) return []
    const one = paused === 1
    const breakdown = Object.entries(summary.byPauseReason)
      .sort(([a, x], [b, y]) => y - x || a.localeCompare(b))
      .map(([reason, count]) => {
        const label = PAUSE_REASONS[reason]
        return label === undefined
          ? `${count} with reason '${reason}'`
          : `${count} because ${label}`
      })
      .join(', ')
    return [
      buildFinding(SUBSCRIPTIONS_PAUSED, {
        title: `${paused} subscription${one ? ' is' : 's are'} paused and not invoicing`,
        description:
          `${paused} of ${summary.total} subscriptions ${one ? 'has' : 'have'} status 'paused'` +
          `${breakdown === '' ? '' : ` (${breakdown})`}. Stripe generates no invoices for a paused ` +
          `subscription until it resumes, so there is no failed payment and nothing to retry. This is a ` +
          `state, not proof of a misconfiguration: some pauses are intentional.`,
        remediation:
          'Review the paused subscriptions in the Dashboard. For those paused by a failed payment or a ' +
          'trial with no card, ask the customer for a payment method and resume. Handle ' +
          'customer.subscription.paused so your app removes access while nothing is billed.',
        docsUrl: DOCS.pauseSubscription,
        affectedResourceId: null,
        affectedResourceType: 'account',
      }),
    ]
  },
})

/**
 * Subscriptions whose latest invoice could not be FINALIZED. The invoice stays a
 * draft that cannot be paid while the subscription stays active, so this is unbilled
 * service that looks healthy (the INVOICE_FINALIZATION readability verify-gate).
 */
export const SUBSCRIPTION_INVOICE_FINALIZATION_FAILED: Rule = defineRule({
  id: 'SUBSCRIPTION_INVOICE_FINALIZATION_FAILED',
  name: 'Subscription invoices failing to finalize',
  severity: 'high',
  category: 'billing',
  requires: ['subscriptions'],
  check: (snapshot) => {
    const summary = snapshot.subscriptionSummary
    // null = region unreadable/denied (deep fetch degraded) — never a finding.
    if (summary === null) return []
    const failed = summary.finalizationFailedCount
    if (failed === 0) return []
    const one = failed === 1
    return [
      buildFinding(SUBSCRIPTION_INVOICE_FINALIZATION_FAILED, {
        title: `${failed} subscription${one ? ' has' : 's have'} an invoice that cannot be paid`,
        description:
          `${failed} of ${summary.total} subscriptions ${one ? 'has' : 'have'} an invoice that failed to ` +
          `finalize. It stays a draft and cannot be paid, but the subscription status does not change, so ` +
          `the customer can keep using a service you are not charging for. Common causes are a missing ` +
          `customer address for automatic tax and no usable payment method type.`,
        remediation:
          'In the Dashboard, filter Subscriptions by "Requires attention" and open each failed invoice to ' +
          'see its error. Fix the cause, then finalize the invoice. Subscribe to ' +
          'invoice.finalization_failed so the next one alerts you.',
        docsUrl: DOCS.subscriptionsRequiringAttention,
        affectedResourceId: null,
        affectedResourceType: 'account',
        estimatedImpact: 'An invoice that never finalizes is never collected.',
      }),
    ]
  },
})

/** The subscription-health cluster (deep tier — skipped in base mode). */
/** Human labels for {@link SubscriptionSummary.byUnpausableReason} buckets. */
const UNPAUSABLE_REASONS: Readonly<Record<string, string>> = {
  classic: 'classic billing mode',
  send_invoice: 'send_invoice collection',
  schedule: 'an attached subscription schedule',
  billing_schedule: 'a billing schedule',
}

/**
 * INFERRED. The pause-on-payment-failure setting itself is Dashboard-only, but a
 * subscription paused with reason `first_payment_failure` / `final_payment_failure`
 * shows it is on. Subscriptions Stripe can't pause (classic billing mode,
 * `send_invoice`, an attached schedule or billing schedule) then stay `past_due`
 * after the first failure and are CANCELED after the final one
 * (subscription-pause-payment.md). Aggregate counts only.
 */
export const PAUSE_ON_FAILURE_WILL_CANCEL: Rule = defineRule({
  id: 'PAUSE_ON_FAILURE_WILL_CANCEL',
  name: 'Pause on payment failure will cancel unpausable subscriptions',
  severity: 'medium',
  category: 'billing',
  requires: ['subscriptions'],
  check: (snapshot) => {
    const summary = snapshot.subscriptionSummary
    if (summary === null) return []
    const evidence =
      (summary.byPauseReason['first_payment_failure'] ?? 0) +
      (summary.byPauseReason['final_payment_failure'] ?? 0)
    const atRisk = summary.unpausableCount
    if (evidence === 0 || atRisk === 0) return []
    const one = atRisk === 1
    const breakdown = Object.entries(summary.byUnpausableReason)
      .sort(([a, x], [b, y]) => y - x || a.localeCompare(b))
      .map(
        ([reason, count]) => `${count} with ${UNPAUSABLE_REASONS[reason] ?? `reason '${reason}'`}`,
      )
      .join(', ')
    return [
      buildFinding(PAUSE_ON_FAILURE_WILL_CANCEL, {
        title: `${atRisk} subscription${one ? '' : 's'} would be canceled, not paused, after failed payments (inferred)`,
        description:
          `Inferred: ${evidence} subscription${evidence === 1 ? ' is' : 's are'} paused after a failed payment, so ` +
          `the account appears to pause on payment failure (the setting itself is Dashboard-only). Stripe ` +
          `can't pause ${atRisk} active, past-due or trialing subscription${one ? '' : 's'} (${breakdown}). ` +
          `If pause is the first-failure action, those stay past_due; if it is the final-failure action, ` +
          `Stripe cancels them instead of pausing.`,
        remediation:
          'Make the subscriptions pausable: migrate classic ones to flexible billing mode, switch send_invoice ' +
          'ones to charge_automatically, and use a pause schedule (or release the schedule) where one is ' +
          'attached. Or, if canceling them is intended, no change is needed. Check the setting under ' +
          'Billing → Revenue recovery.',
        docsUrl: DOCS.pauseOnPaymentFailure,
        affectedResourceId: null,
        affectedResourceType: 'account',
      }),
    ]
  },
})

export const subscriptionRules: Rule[] = [
  TRIAL_WITHOUT_PAYMENT_COLLECTION,
  SUBSCRIPTIONS_PAST_DUE_ACCUMULATING,
  SUBSCRIPTION_COLLECTION_PAUSED,
  SUBSCRIPTIONS_PAUSED,
  SUBSCRIPTION_INVOICE_FINALIZATION_FAILED,
  PAUSE_ON_FAILURE_WILL_CANCEL,
]
