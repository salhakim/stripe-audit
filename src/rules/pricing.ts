/**
 * stripe-audit — pricing rule cluster.
 *
 * Eight pure `(snapshot) => Finding[]` rules over the `products` + `prices` base
 * regions, re-grounded against the v1 rule-readability audit and the Stripe
 * docs (manage prices; the Price and Product API objects).
 *
 * The snapshot is price-centric: products are reached via `price.product`, so a
 * product with ZERO prices is invisible here (a named limitation recorded in
 * docs/rules.md). ALL_PRICES_INACTIVE relies on the fetcher carrying
 * BOTH active and inactive prices (no `active:true` filter). Every rule's
 * `requires` is a subset of {'products','prices'}, so the cluster derives to base tier.
 */
import { defineRule } from '../define-rule'
import type { Finding, Rule, SnapshotPrice, SnapshotProduct, StripeAccountSnapshot } from '../types'
import { buildFinding } from './_finding'
import { DOCS } from './_docs'
import { taxIsCalculated } from './_shared'

/** Group the snapshot's prices by their product id. */
function pricesByProduct(snapshot: StripeAccountSnapshot): Map<string, SnapshotPrice[]> {
  const map = new Map<string, SnapshotPrice[]>()
  for (const price of snapshot.prices) {
    const list = map.get(price.product.id) ?? []
    list.push(price)
    map.set(price.product.id, list)
  }
  return map
}

/** Distinct products reached via prices (first occurrence wins; zero-price products are invisible). */
function distinctProducts(snapshot: StripeAccountSnapshot): SnapshotProduct[] {
  const seen = new Map<string, SnapshotProduct>()
  for (const price of snapshot.prices) {
    if (!seen.has(price.product.id)) seen.set(price.product.id, price.product)
  }
  return [...seen.values()]
}

/**
 * A grouping key for "same shape" prices: currency + type + recurring cadence +
 * amount. The amount dimension is `'custom'` for a pay-what-you-want
 * price (`custom_unit_amount` non-null per the Price schema — prices_object.md:113)
 * else the stringified `unitAmount`, so a fixed price and a PWYW price on the
 * same product/currency/cadence are intentionally-distinct offerings, never
 * duplicates — while two same-amount fixed prices, or two PWYW prices, on one
 * cadence still collide. `null` unitAmount stringifies ('null'), so two
 * amountless (tiered) prices still collide — the prior behavior on that edge,
 * kept deliberately. Accepted trade-off:
 * two FIXED prices with different amounts on one cadence no longer flag
 * (grandfathered/tiered offerings are usually intentional).
 */
function priceShapeKey(price: SnapshotPrice): string {
  const cadence = price.recurring
    ? `${price.recurring.interval}:${price.recurring.intervalCount}`
    : 'one_time'
  const amount = price.customUnitAmount !== null ? 'custom' : String(price.unitAmount)
  return `${price.currency}|${price.type}|${cadence}|${amount}`
}

/** Active recurring price with no lookup key — brittle references on price recreation. */
export const PRICE_NO_LOOKUP_KEY: Rule = defineRule({
  id: 'PRICE_NO_LOOKUP_KEY',
  name: 'Active recurring price has no lookup key',
  severity: 'low',
  category: 'pricing',
  requires: ['prices'],
  check: (snapshot) =>
    snapshot.prices
      .filter((p) => p.active && p.type === 'recurring' && p.lookupKey === null)
      .map((p) =>
        buildFinding(PRICE_NO_LOOKUP_KEY, {
          title: 'Active recurring price has no lookup key',
          description: `Price ${p.id} is active and recurring but has no lookup_key. Referencing prices by raw id is brittle — a lookup_key lets you swap the underlying price without a code change.`,
          remediation:
            'Assign a stable lookup_key to the price so your integration references it by key, not id.',
          docsUrl: DOCS.managePrices,
          affectedResourceId: p.id,
          affectedResourceType: 'price',
        }),
      ),
})

/**
 * An active product whose prices are ALL inactive — it cannot be bought by price ID.
 * Not proof it cannot be sold: prices created inline with `price_data` are always
 * `active=false` (manage-prices.md), so an integration that prices inline produces
 * exactly this shape on purpose. Hence `medium`, and the text says so.
 */
export const ALL_PRICES_INACTIVE: Rule = defineRule({
  id: 'ALL_PRICES_INACTIVE',
  name: 'Active product has no active price',
  severity: 'medium',
  category: 'pricing',
  requires: ['products', 'prices'],
  check: (snapshot) => {
    const byProduct = pricesByProduct(snapshot)
    const findings: Finding[] = []
    for (const product of distinctProducts(snapshot)) {
      if (!product.active) continue
      const prices = byProduct.get(product.id) ?? []
      if (prices.length > 0 && prices.every((p) => !p.active)) {
        findings.push(
          buildFinding(ALL_PRICES_INACTIVE, {
            title: 'Active product has no active price',
            description: `Product ${product.id} (${product.name}) is active but every one of its prices is inactive, so it cannot be bought by price ID: Stripe does not let an inactive price be added to new invoices or subscriptions. If your integration creates prices inline with \`price_data\`, this is expected, because Stripe marks inline prices inactive.`,
            remediation:
              'If customers should buy this product by price ID, activate a price for it. If it is no longer sold, archive the product. If you price it inline with `price_data`, suppress this rule.',
            docsUrl: DOCS.managePrices,
            affectedResourceId: product.id,
            affectedResourceType: 'product',
          }),
        )
      }
    }
    return findings
  },
})

/** An active price explicitly set to 0 — likely an unintended giveaway (distinct from null/tiered). */
export const PRICE_ZERO_AMOUNT: Rule = defineRule({
  id: 'PRICE_ZERO_AMOUNT',
  name: 'Active price set to zero',
  severity: 'medium',
  category: 'pricing',
  requires: ['prices'],
  check: (snapshot) =>
    snapshot.prices
      // unitAmount === 0 ONLY — null means tiered/custom billing (not a zero price).
      .filter((p) => p.active && p.unitAmount === 0)
      .map((p) =>
        buildFinding(PRICE_ZERO_AMOUNT, {
          title: 'Active price is set to zero',
          description: `Price ${p.id} is active with a unit amount of 0 ${p.currency.toUpperCase()}. If this is not an intentional free tier, the product is being given away.`,
          remediation:
            'Confirm the zero amount is intentional; otherwise set a non-zero unit amount.',
          docsUrl: DOCS.managePrices,
          affectedResourceId: p.id,
          affectedResourceType: 'price',
        }),
      ),
})

/**
 * A product whose default_price points at an inactive price. Stripe requires the
 * default price to be active (manage-prices.md). A product with NO default price
 * is normal — products created through the API have none unless one is set — so
 * that case does not fire. The rule id keeps its historical name.
 */
export const DEFAULT_PRICE_MISSING_OR_INACTIVE: Rule = defineRule({
  id: 'DEFAULT_PRICE_MISSING_OR_INACTIVE',
  name: 'Product default price is inactive',
  severity: 'low',
  category: 'pricing',
  requires: ['products', 'prices'],
  check: (snapshot) => {
    const activeById = new Map(snapshot.prices.map((p) => [p.id, p.active]))
    const findings: Finding[] = []
    for (const product of distinctProducts(snapshot)) {
      if (!product.active) continue
      const def = product.defaultPrice
      // Fire only when the default is found in the snapshot AND inactive. A null
      // default is normal for API-created products; an id the snapshot does not
      // hold is left indeterminate.
      if (def !== null && activeById.get(def) === false) {
        findings.push(
          buildFinding(DEFAULT_PRICE_MISSING_OR_INACTIVE, {
            title: 'Product default price is inactive',
            description: `Product ${product.id} (${product.name}) has default price ${def}, which is inactive. Stripe requires a product's default price to be active, and anything that reads default_price (a pricing page, for example) gets a price that cannot be added to new invoices or subscriptions.`,
            remediation:
              'Set the product default price to one of its active prices, or archive the product if it is no longer sold.',
            docsUrl: DOCS.managePrices,
            affectedResourceId: product.id,
            affectedResourceType: 'product',
          }),
        )
      }
    }
    return findings
  },
})

/** More than one active price for the same product + currency + cadence + amount shape — ambiguous canonical price. */
export const MULTIPLE_ACTIVE_PRICES_PER_PRODUCT: Rule = defineRule({
  id: 'MULTIPLE_ACTIVE_PRICES_PER_PRODUCT',
  name: 'Multiple active prices for the same product and cadence',
  severity: 'low',
  category: 'pricing',
  requires: ['products', 'prices'],
  check: (snapshot) => {
    const byProduct = pricesByProduct(snapshot)
    const findings: Finding[] = []
    for (const [productId, prices] of byProduct) {
      const shapes = new Map<string, number>()
      for (const p of prices) {
        if (!p.active) continue
        shapes.set(priceShapeKey(p), (shapes.get(priceShapeKey(p)) ?? 0) + 1)
      }
      if ([...shapes.values()].some((n) => n > 1)) {
        findings.push(
          buildFinding(MULTIPLE_ACTIVE_PRICES_PER_PRODUCT, {
            title: 'Multiple active prices for the same product and cadence',
            description: `Product ${productId} has more than one active price with the same currency, billing cadence, and amount. Stripe allows this, but identical active prices make it unclear which one new customers should get, and code that looks a price up by product can pick either.`,
            remediation:
              'If the duplicates are not intentional, archive the extras and give the one you keep a lookup_key. Keep any you still need for existing subscribers active.',
            docsUrl: DOCS.managePrices,
            affectedResourceId: productId,
            affectedResourceType: 'product',
          }),
        )
      }
    }
    return findings
  },
})

/**
 * An active price with no explicit tax behavior AND no account default to fall back
 * on, on an account that actually calculates tax: Stripe Tax status `active`, or a
 * third-party tax provider. Without either, tax behavior has no effect, so the rule
 * stays quiet. Stripe applies the account's default tax behavior to every price
 * that leaves its own unspecified, so with a default set there is nothing to fix.
 * Requires `tax`: when that region is refused the default is unknown, and the
 * engine skips the rule. One finding per price; the engine groups repeats.
 */
export const PRICE_TAX_BEHAVIOR_UNSPECIFIED: Rule = defineRule({
  id: 'PRICE_TAX_BEHAVIOR_UNSPECIFIED',
  name: 'Active price has unspecified tax behavior',
  severity: 'medium',
  category: 'pricing',
  requires: ['prices', 'tax'],
  check: (snapshot) => {
    const tax = snapshot.taxSettings
    if (tax === null || tax.defaultTaxBehavior !== null) return []
    if (!taxIsCalculated(tax)) return []
    return snapshot.prices
      .filter((p) => p.active && (p.taxBehavior === null || p.taxBehavior === 'unspecified'))
      .map((p) =>
        buildFinding(PRICE_TAX_BEHAVIOR_UNSPECIFIED, {
          title: 'Active price has unspecified tax behavior',
          description: `Price ${p.id} is active with tax_behavior unspecified, and the account has no default tax behavior. ${tax.provider === 'stripe' ? 'Stripe Tax' : `Your tax provider (${tax.provider})`} needs one or the other to know whether the amount already includes tax.`,
          remediation:
            "Set a default tax behavior in your Stripe Tax settings; it covers every price that leaves its own unspecified. To treat one price differently, set its tax_behavior to 'inclusive' or 'exclusive' (this cannot be changed later).",
          docsUrl: DOCS.taxBehavior,
          affectedResourceId: p.id,
          affectedResourceType: 'price',
        }),
      )
  },
})

/** A pay-what-you-want price with no minimum — customers can pay zero. */
export const CUSTOM_UNIT_AMOUNT_NO_MINIMUM: Rule = defineRule({
  id: 'CUSTOM_UNIT_AMOUNT_NO_MINIMUM',
  name: 'Customer-chosen price has no minimum',
  severity: 'medium',
  category: 'pricing',
  requires: ['prices'],
  check: (snapshot) =>
    snapshot.prices
      .filter((p) => p.active && p.customUnitAmount !== null && p.customUnitAmount.minimum === null)
      .map((p) =>
        buildFinding(CUSTOM_UNIT_AMOUNT_NO_MINIMUM, {
          title: 'Customer-chosen price has no minimum',
          description: `Price ${p.id} lets the customer choose the amount (custom_unit_amount) but sets no minimum. Customers can pay arbitrarily little — including effectively nothing.`,
          remediation: 'Set a minimum on the custom unit amount so pay-what-you-want has a floor.',
          docsUrl: DOCS.managePrices,
          affectedResourceId: p.id,
          affectedResourceType: 'price',
        }),
      ),
})

/** A product that mixes per-currency Price objects AND on-price currency_options. */
export const CROSS_CURRENCY_PRICES: Rule = defineRule({
  id: 'CROSS_CURRENCY_PRICES',
  name: 'Product mixes multi-currency mechanisms',
  severity: 'low',
  category: 'pricing',
  requires: ['products', 'prices'],
  check: (snapshot) => {
    const byProduct = pricesByProduct(snapshot)
    const findings: Finding[] = []
    for (const [productId, prices] of byProduct) {
      const active = prices.filter((p) => p.active)
      const baseCurrencies = new Set(active.map((p) => p.currency))
      const hasCurrencyOptions = active.some((p) => p.currencyOptions.length > 0)
      if (hasCurrencyOptions && baseCurrencies.size > 1) {
        findings.push(
          buildFinding(CROSS_CURRENCY_PRICES, {
            title: 'Product mixes multi-currency mechanisms',
            description: `Product ${productId} has active prices in multiple base currencies AND prices using currency_options. Mixing per-currency Price objects with on-price currency_options makes "which price applies" ambiguous and easy to misconfigure.`,
            remediation:
              'Pick one multi-currency mechanism per product — either separate Price objects per currency, or a single price with currency_options.',
            docsUrl: DOCS.managePrices,
            affectedResourceId: productId,
            affectedResourceType: 'product',
          }),
        )
      }
    }
    return findings
  },
})

/** The pricing rule cluster, in stable order. Aggregated into ALL_RULES by `index.ts`. */
export const pricingRules: Rule[] = [
  PRICE_NO_LOOKUP_KEY,
  ALL_PRICES_INACTIVE,
  PRICE_ZERO_AMOUNT,
  DEFAULT_PRICE_MISSING_OR_INACTIVE,
  MULTIPLE_ACTIVE_PRICES_PER_PRODUCT,
  PRICE_TAX_BEHAVIOR_UNSPECIFIED,
  CUSTOM_UNIT_AMOUNT_NO_MINIMUM,
  CROSS_CURRENCY_PRICES,
]
