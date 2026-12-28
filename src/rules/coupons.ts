/**
 * stripe-audit — coupon rule cluster (deep tier).
 *
 * Routed to deep mode by the verify-gate DEEP-SCOPE verdict
 * (the COUPON_SCOPE readability verify-gate): the Coupon is its own API resource
 * outside the base-6 read scopes, so coupon reads need their own restricted-key
 * permission. Both rules declare `requires: ['coupons']` and are SKIPPED in
 * base mode. The third coupon rule from the original spec (the coupon→price
 * linkage one) is a permanent non-goal — no such linkage exists in Stripe's
 * model; see `src/rules/dropped.ts` and the verify-gate.
 */
import { defineRule } from '../define-rule'
import type { Finding, Rule, RuleOptions, StripeAccountSnapshot } from '../types'
import { buildFinding } from './_finding'
import { DOCS } from './_docs'

/**
 * Default trip threshold for {@link HIGH_PERCENT_COUPON} — a still-valid coupon
 * at or above this percent_off is treated as a giveaway-grade discount.
 */
export const DEFAULT_HIGH_PERCENT_THRESHOLD = 90

/**
 * Default trip threshold for {@link HIGH_AMOUNT_COUPON}, in Stripe's smallest
 * currency unit (the unit `amount_off` is stored in) — 50 000 is 500.00 in a
 * two-decimal currency and ¥50,000 in JPY, a zero-decimal one.
 *
 * NO EXCHANGE RATES: there is NO coupon→price linkage in Stripe's model (that
 * linkage is a permanent non-goal — see `dropped.ts` COUPON_FOREVER_ON_ALL_PRICES),
 * so the rule cannot judge a discount relative to what it discounts, and it does
 * not convert between currencies. It compares each amount (the coupon's own and
 * every `currency_options` amount) against this raw smallest-unit threshold. Tune
 * per-account via the guarded `threshold` override, exactly like the percent rule.
 */
export const DEFAULT_HIGH_AMOUNT_THRESHOLD = 50_000

/**
 * Currencies whose smallest unit is the whole unit (no decimals), per
 * https://docs.stripe.com/currencies#zero-decimal. `amount_off: 50000` in JPY is
 * ¥50,000, not ¥500.00.
 */
const ZERO_DECIMAL_CURRENCIES: ReadonlySet<string> = new Set([
  'bif',
  'clp',
  'djf',
  'gnf',
  'jpy',
  'kmf',
  'krw',
  'mga',
  'pyg',
  'rwf',
  'ugx',
  'vnd',
  'vuv',
  'xaf',
  'xof',
  'xpf',
])

/** Currencies with three decimal places, per https://docs.stripe.com/currencies#three-decimal. */
const THREE_DECIMAL_CURRENCIES: ReadonlySet<string> = new Set(['bhd', 'jod', 'kwd', 'omr', 'tnd'])

/**
 * Render a smallest-unit amount in major units for its currency, e.g.
 * `(50000, 'usd')` → `500.00 USD`, `(50000, 'jpy')` → `50000 JPY`.
 */
export function formatMinorAmount(amount: number, currency: string): string {
  const code = currency.toLowerCase()
  const decimals = ZERO_DECIMAL_CURRENCIES.has(code)
    ? 0
    : THREE_DECIMAL_CURRENCIES.has(code)
      ? 3
      : 2
  return `${(amount / 10 ** decimals).toFixed(decimals)} ${code.toUpperCase()}`
}

/** The remediation every coupon rule shares: a coupon's redemption limits cannot be edited after creation. */
const COUPON_REMEDIATION =
  'Delete the coupon (existing discounts stay) or deactivate its promotion codes. A coupon cannot be ' +
  'edited to add redeem_by or max_redemptions after it is created; only its name, metadata and ' +
  'currency_options can change.'

/**
 * How wide a coupon's discount reaches, from `applies_to.products`.
 *
 * An unscoped coupon (`null`) hits the whole catalog — the worst case, and the
 * default, since `applies_to` is only present when someone deliberately narrowed
 * it. An EMPTY array is treated as unscoped too: Stripe does not produce a
 * restriction to zero products, and "scoped to 0 product(s)" would be a
 * confusing claim to print at an operator.
 *
 * The linkage is product-level only. There is no coupon→price linkage in
 * Stripe's model, which is why `COUPON_FOREVER_ON_ALL_PRICES` is a permanent
 * non-goal (see `src/rules/dropped.ts`) and why this reports a COUNT rather than
 * resolving product names — that would need a cross-region join the snapshot
 * deliberately does not do.
 */
function blastRadius(appliesToProducts: string[] | null): string {
  const count = appliesToProducts?.length ?? 0
  if (count === 0) {
    return 'It is not scoped to any product, so it applies to ALL products in the catalog.'
  }
  return `It is scoped to ${count} product${count === 1 ? '' : 's'}.`
}

/** A currently-valid coupon whose percent_off is at giveaway level. */
export const HIGH_PERCENT_COUPON: Rule = defineRule({
  id: 'HIGH_PERCENT_COUPON',
  name: 'Valid coupon with a giveaway-level percent discount',
  severity: 'medium',
  category: 'pricing',
  requires: ['coupons'],
  check: (snapshot: StripeAccountSnapshot, options?: RuleOptions): Finding[] => {
    // Same guarded-override idiom as WEBHOOK_TOO_MANY_ENDPOINTS: only a finite
    // 0..100 number tunes the trip point; anything else keeps the default.
    const override = options?.threshold
    const threshold =
      typeof override === 'number' && Number.isFinite(override) && override >= 0 && override <= 100
        ? override
        : DEFAULT_HIGH_PERCENT_THRESHOLD
    return (snapshot.coupons ?? [])
      .filter((c) => c.valid && c.percentOff !== null && c.percentOff >= threshold)
      .map((coupon) =>
        buildFinding(HIGH_PERCENT_COUPON, {
          title: `Coupon ${coupon.name ?? coupon.id} takes ${coupon.percentOff}% off and is still redeemable`,
          description:
            `Coupon '${coupon.name ?? coupon.id}' is valid with percent_off ${coupon.percentOff} ` +
            `(≥ ${threshold}%). A leaked or forgotten giveaway-grade coupon silently erases revenue on ` +
            'every invoice it touches.',
          remediation: `${COUPON_REMEDIATION} Keep steep discounts on short-lived, single-use promotion codes instead.`,
          docsUrl: DOCS.coupons,
          affectedResourceId: coupon.id,
          affectedResourceType: 'coupon',
        }),
      )
  },
})

/** A currently-valid coupon whose fixed amount_off is at giveaway level. */
export const HIGH_AMOUNT_COUPON: Rule = defineRule({
  id: 'HIGH_AMOUNT_COUPON',
  name: 'Valid coupon with a giveaway-level fixed discount',
  severity: 'medium',
  category: 'pricing',
  requires: ['coupons'],
  check: (snapshot: StripeAccountSnapshot, options?: RuleOptions): Finding[] => {
    // Same guarded-override idiom as HIGH_PERCENT_COUPON, but the trip point is an
    // absolute minor-unit amount (no 0..100 ceiling): any finite non-negative number
    // tunes it, anything else keeps the default.
    const override = options?.threshold
    const threshold =
      typeof override === 'number' && Number.isFinite(override) && override >= 0
        ? override
        : DEFAULT_HIGH_AMOUNT_THRESHOLD
    return (snapshot.coupons ?? []).flatMap((coupon) => {
      if (!coupon.valid || coupon.amountOff === null) return []
      // Every amount the coupon can take off: its own, plus each currency_options
      // amount on a multi-currency coupon. The largest at/over the threshold is
      // the one reported.
      const amounts: Array<[string | null, number]> = [
        [coupon.currency, coupon.amountOff],
        ...Object.entries(coupon.amountOffByCurrency),
      ]
      const over = amounts.filter(([, amount]) => amount >= threshold).sort(([, a], [, b]) => b - a)
      if (over.length === 0) return []
      const [currency, amount] = over[0]
      // Currency may be null on some coupons — fall back to the raw smallest-unit value.
      const shown = currency
        ? formatMinorAmount(amount, currency)
        : `${amount} (smallest currency unit)`
      const others =
        over.length > 1
          ? ` (${over.length} of its currency amounts are at or over the threshold)`
          : ''
      return [
        buildFinding(HIGH_AMOUNT_COUPON, {
          title: `Coupon ${coupon.name ?? coupon.id} takes ${shown} off and is still redeemable`,
          description:
            `Coupon '${coupon.name ?? coupon.id}' is valid with a fixed discount of ${shown}${others}, ` +
            `at or over the threshold of ${threshold} in the currency's smallest unit. A leaked or ` +
            'forgotten large fixed discount silently erases revenue on every invoice it touches. (The ' +
            'threshold is absolute and not converted between currencies: Stripe links coupons to ' +
            'products, not prices, so there is nothing to size it against. Tune it to your pricing.)',
          remediation: `${COUPON_REMEDIATION} Keep steep discounts on short-lived, single-use promotion codes instead.`,
          docsUrl: DOCS.coupons,
          affectedResourceId: coupon.id,
          affectedResourceType: 'coupon',
        }),
      ]
    })
  },
})

/** A duration:'forever' coupon that is still valid — a permanent discount. */
export const FOREVER_COUPON_STILL_VALID: Rule = defineRule({
  id: 'FOREVER_COUPON_STILL_VALID',
  name: 'Forever-duration coupon is still valid',
  severity: 'medium',
  category: 'pricing',
  requires: ['coupons'],
  check: (snapshot) =>
    (snapshot.coupons ?? [])
      .filter((c) => c.valid && c.duration === 'forever')
      .map((coupon) =>
        buildFinding(FOREVER_COUPON_STILL_VALID, {
          title: `Coupon ${coupon.name ?? coupon.id} discounts forever and is still redeemable`,
          description:
            `Coupon '${coupon.name ?? coupon.id}' has duration 'forever': once applied, it discounts ` +
            'every invoice for that customer indefinitely. While it stays valid, every new redemption is ' +
            'a permanent revenue reduction. ' +
            blastRadius(coupon.appliesToProducts),
          remediation:
            `If the forever discount is not intentional: ${COUPON_REMEDIATION} For future promotions, ` +
            "create coupons with duration 'once' or 'repeating'.",
          docsUrl: DOCS.coupons,
          affectedResourceId: coupon.id,
          affectedResourceType: 'coupon',
        }),
      ),
})

/**
 * A valid coupon restricted (`applies_to.products`) to products that are all
 * inactive, so it can discount nothing anyone can buy. A product the audit cannot see
 * (it has no price in the prices list) is unknown, never assumed inactive.
 */
export const COUPON_RESTRICTED_TO_INACTIVE_PRODUCTS: Rule = defineRule({
  id: 'COUPON_RESTRICTED_TO_INACTIVE_PRODUCTS',
  name: 'Valid coupon restricted to inactive products',
  severity: 'low',
  category: 'pricing',
  requires: ['coupons', 'prices'],
  check: (snapshot) => {
    const active = new Map<string, boolean>()
    for (const price of snapshot.prices) active.set(price.product.id, price.product.active)
    return (snapshot.coupons ?? [])
      .filter((c) => c.valid && (c.appliesToProducts?.length ?? 0) > 0)
      .filter((c) => (c.appliesToProducts ?? []).every((id) => active.get(id) === false))
      .map((coupon) => {
        const count = coupon.appliesToProducts?.length ?? 0
        return buildFinding(COUPON_RESTRICTED_TO_INACTIVE_PRODUCTS, {
          title: `Coupon ${coupon.name ?? coupon.id} only applies to inactive products`,
          description:
            `Coupon '${coupon.name ?? coupon.id}' is still valid, but it is restricted to ${count} ` +
            `product${count === 1 ? '' : 's'} and ${count === 1 ? 'it is' : 'all of them are'} inactive. ` +
            'It discounts nothing a customer can buy, so a promotion built on it gives no discount.',
          remediation:
            'Point the promotion at a coupon scoped to products you still sell (applies_to cannot be ' +
            'edited after a coupon is created), or reactivate the product. If the coupon is retired, delete it.',
          docsUrl: DOCS.coupons,
          affectedResourceId: coupon.id,
          affectedResourceType: 'coupon',
        })
      })
  },
})

/** The coupon cluster (deep tier — skipped in base mode). */
export const couponRules: Rule[] = [
  HIGH_PERCENT_COUPON,
  HIGH_AMOUNT_COUPON,
  FOREVER_COUPON_STILL_VALID,
  COUPON_RESTRICTED_TO_INACTIVE_PRODUCTS,
]
