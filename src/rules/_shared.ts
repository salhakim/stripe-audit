/**
 * stripe-audit — small predicates shared by more than one rule cluster.
 *
 * Event destinations:
 * `events_from` on a v2 event destination names whose events it receives:
 * `@self` (the account that owns the destination), `@accounts` (accounts it
 * manages), and the `@organization_members` variants. When the field is absent the
 * destination receives the owning account's events
 * (api/v2_event_destinations_object.md). Rules that count a destination as coverage
 * for this account's billing events must check it, or a destination that only
 * relays connected-account events reads as coverage it does not provide.
 */
import type { SnapshotTaxSettings, StripeAccountSnapshot, ThinEventDestination } from '../types'

/** True when the destination receives the owning account's own events. */
export function receivesOwnEvents(dest: Pick<ThinEventDestination, 'eventsFrom'>): boolean {
  return (
    dest.eventsFrom === null || dest.eventsFrom.length === 0 || dest.eventsFrom.includes('@self')
  )
}

/**
 * True when at least one ACTIVE price is recurring, i.e. the account sells
 * subscriptions. Rules about subscription tooling (the customer portal,
 * subscription webhooks) use it so a one-time-payments account is not told to
 * configure them.
 */
export function hasActiveRecurringPrice(snapshot: StripeAccountSnapshot): boolean {
  return snapshot.prices.some((p) => p.active && p.type === 'recurring')
}

/**
 * True when tax is actually calculated on this account: Stripe Tax settings are
 * `active`, or a third-party tax app is the provider (it does the calculation, so
 * Stripe's own status does not apply). Tax-behavior rules only matter then.
 */
export function taxIsCalculated(tax: SnapshotTaxSettings): boolean {
  return tax.status === 'active' || tax.provider !== 'stripe'
}
