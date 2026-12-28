/**
 * Coupon cluster unit tests.
 *
 * HIGH_PERCENT_COUPON: trigger at/above threshold (default 90), threshold
 * override + garbage-override fallback, clean below threshold / invalid /
 * amount-based / null region. FOREVER_COUPON_STILL_VALID: trigger on valid
 * forever coupons, clean on expired-or-bounded / null region. Both deep tier.
 */
import { describe, it, expect } from 'vitest'
import {
  HIGH_PERCENT_COUPON,
  HIGH_AMOUNT_COUPON,
  FOREVER_COUPON_STILL_VALID,
  COUPON_RESTRICTED_TO_INACTIVE_PRODUCTS,
  DEFAULT_HIGH_PERCENT_THRESHOLD,
  DEFAULT_HIGH_AMOUNT_THRESHOLD,
  formatMinorAmount,
} from '../../src/rules/coupons'
import { isDeepRule } from '../../src/engine'
import type { SnapshotCoupon, SnapshotPrice, StripeAccountSnapshot } from '../../src/types'

const coupon = (over: Partial<SnapshotCoupon> = {}): SnapshotCoupon => ({
  id: 'co_1',
  name: null,
  percentOff: null,
  amountOff: null,
  currency: null,
  duration: 'once',
  valid: true,
  appliesToProducts: null,
  amountOffByCurrency: {},
  ...over,
})

function snapWith(coupons: SnapshotCoupon[] | null): StripeAccountSnapshot {
  return {
    auditScope: 'deep',
    accountMode: 'test',
    livemode: false,
    account: {
      id: 'acct_1',
      defaultAccountTaxIds: [],
      statementDescriptor: null,
      branding: { icon: null, logo: null },
      defaultAccountTaxIdsSet: false,
      chargesEnabled: true,
      requirements: null,
    },
    webhookEndpoints: [],
    prices: [],
    portalConfigurations: [],
    taxSettings: null,
    subscriptionSummary: null,
    meters: null,
    thinEventDestinations: null,
    radarSettings: null,
    coupons,
    undeliveredEvents: null,
    scopeProbe: [{ scope: 'coupons', granted: coupons !== null }],
    truncated: [],
  }
}

describe('HIGH_PERCENT_COUPON', () => {
  it(`fires per valid coupon at/above the default ${DEFAULT_HIGH_PERCENT_THRESHOLD}% threshold`, () => {
    const findings = HIGH_PERCENT_COUPON.check(
      snapWith([
        coupon({ id: 'co_90', percentOff: 90 }),
        coupon({ id: 'co_100', percentOff: 100, name: 'FREE4EVER' }),
        coupon({ id: 'co_50', percentOff: 50 }),
      ]),
    )
    expect(findings.map((f) => f.affectedResourceId).sort()).toEqual(['co_100', 'co_90'])
    for (const finding of findings) {
      expect(finding.severity).toBe('medium')
      expect(finding.affectedResourceType).toBe('coupon')
      expect(finding.docsUrl).toMatch(/^https:\/\/(stripe\.com|docs\.stripe\.com)\//)
      expect(finding.title).toBeTruthy()
      expect(finding.remediation).toBeTruthy()
    }
  })

  it('honors a finite 0..100 threshold override; garbage overrides fall back', () => {
    const snap = snapWith([coupon({ percentOff: 60 })])
    expect(HIGH_PERCENT_COUPON.check(snap, { threshold: 50 })).toHaveLength(1)
    expect(HIGH_PERCENT_COUPON.check(snap, { threshold: NaN })).toEqual([])
    expect(HIGH_PERCENT_COUPON.check(snap, { threshold: 101 })).toEqual([])
    expect(HIGH_PERCENT_COUPON.check(snap, { threshold: -1 })).toEqual([])
  })

  it('is clean for invalid, amount-based, below-threshold, and null-region cases', () => {
    expect(
      HIGH_PERCENT_COUPON.check(
        snapWith([
          coupon({ percentOff: 95, valid: false }),
          coupon({ amountOff: 5000, currency: 'usd' }),
          coupon({ percentOff: 89.9 }),
        ]),
      ),
    ).toEqual([])
    expect(HIGH_PERCENT_COUPON.check(snapWith(null))).toEqual([])
  })

  it("declares requires: ['coupons'] and derives to deep tier", () => {
    expect(HIGH_PERCENT_COUPON.requires).toEqual(['coupons'])
    expect(isDeepRule(HIGH_PERCENT_COUPON)).toBe(true)
  })
})

describe('HIGH_AMOUNT_COUPON', () => {
  it(`fires per valid coupon at/above the default ${DEFAULT_HIGH_AMOUNT_THRESHOLD} minor-unit threshold`, () => {
    const findings = HIGH_AMOUNT_COUPON.check(
      snapWith([
        coupon({ id: 'co_500', amountOff: 50_000, currency: 'usd' }),
        coupon({ id: 'co_1k', amountOff: 100_000, currency: 'usd', name: 'BIGDEAL' }),
        coupon({ id: 'co_5', amountOff: 500, currency: 'usd' }),
      ]),
    )
    expect(findings.map((f) => f.affectedResourceId).sort()).toEqual(['co_1k', 'co_500'])
    for (const finding of findings) {
      expect(finding.severity).toBe('medium')
      expect(finding.affectedResourceType).toBe('coupon')
      expect(finding.docsUrl).toMatch(/^https:\/\/(stripe\.com|docs\.stripe\.com)\//)
      expect(finding.title).toBeTruthy()
      expect(finding.remediation).toBeTruthy()
    }
  })

  it('honors a finite ≥0 threshold override; garbage overrides fall back', () => {
    const snap = snapWith([coupon({ amountOff: 5_000, currency: 'usd' })])
    expect(HIGH_AMOUNT_COUPON.check(snap, { threshold: 1_000 })).toHaveLength(1)
    expect(HIGH_AMOUNT_COUPON.check(snap, { threshold: NaN })).toEqual([]) // 5_000 < default 50_000
    expect(HIGH_AMOUNT_COUPON.check(snap, { threshold: -1 })).toEqual([])
    expect(HIGH_AMOUNT_COUPON.check(snap, { threshold: Infinity })).toEqual([])
  })

  it('renders a null-currency amount without crashing (smallest-unit fallback)', () => {
    const findings = HIGH_AMOUNT_COUPON.check(
      snapWith([coupon({ id: 'co_nc', amountOff: 90_000, currency: null })]),
    )
    expect(findings).toHaveLength(1)
    expect(findings[0].title).toContain('90000 (smallest currency unit)')
  })

  it('formats zero-decimal and three-decimal currencies correctly (no blanket divide by 100)', () => {
    expect(formatMinorAmount(50_000, 'usd')).toBe('500.00 USD')
    expect(formatMinorAmount(50_000, 'jpy')).toBe('50000 JPY')
    expect(formatMinorAmount(50_000, 'KRW')).toBe('50000 KRW')
    expect(formatMinorAmount(50_000, 'kwd')).toBe('50.000 KWD')
    const [jpy] = HIGH_AMOUNT_COUPON.check(
      snapWith([coupon({ amountOff: 50_000, currency: 'jpy' })]),
    )
    expect(jpy.title).toContain('50000 JPY')
    expect(jpy.title).not.toContain('500.00')
  })

  it('considers currency_options amounts and reports the largest one over the threshold', () => {
    const multi = coupon({
      id: 'co_multi',
      amountOff: 1_000,
      currency: 'usd',
      amountOffByCurrency: { eur: 900, jpy: 80_000 },
    })
    const findings = HIGH_AMOUNT_COUPON.check(snapWith([multi]))
    expect(findings).toHaveLength(1)
    expect(findings[0].title).toContain('80000 JPY')
    // Below the threshold in every currency → clean.
    const small = coupon({ amountOff: 1_000, currency: 'usd', amountOffByCurrency: { eur: 900 } })
    expect(HIGH_AMOUNT_COUPON.check(snapWith([small]))).toEqual([])
  })

  it('is clean for invalid, percent-based, below-threshold, and null-region cases', () => {
    expect(
      HIGH_AMOUNT_COUPON.check(
        snapWith([
          coupon({ amountOff: 99_999, currency: 'usd', valid: false }),
          coupon({ percentOff: 95 }),
          coupon({ amountOff: 49_999, currency: 'usd' }),
        ]),
      ),
    ).toEqual([])
    expect(HIGH_AMOUNT_COUPON.check(snapWith(null))).toEqual([])
  })

  it("declares requires: ['coupons'] and derives to deep tier", () => {
    expect(HIGH_AMOUNT_COUPON.requires).toEqual(['coupons'])
    expect(isDeepRule(HIGH_AMOUNT_COUPON)).toBe(true)
  })
})

describe('FOREVER_COUPON_STILL_VALID', () => {
  it('fires per valid forever coupon', () => {
    const findings = FOREVER_COUPON_STILL_VALID.check(
      snapWith([
        coupon({ id: 'co_forever', duration: 'forever', percentOff: 20 }),
        coupon({ id: 'co_once', duration: 'once' }),
      ]),
    )
    expect(findings).toHaveLength(1)
    expect(findings[0].affectedResourceId).toBe('co_forever')
    expect(findings[0].severity).toBe('medium')
    expect(findings[0].docsUrl).toMatch(/^https:\/\/(stripe\.com|docs\.stripe\.com)\//)
  })

  it('states the blast radius: unscoped means ALL products', () => {
    const [finding] = FOREVER_COUPON_STILL_VALID.check(
      snapWith([coupon({ id: 'co_forever', duration: 'forever', appliesToProducts: null })]),
    )
    expect(finding.description).toContain('applies to ALL products')
  })

  it('states the blast radius: a scoped coupon reports its product count', () => {
    const [finding] = FOREVER_COUPON_STILL_VALID.check(
      snapWith([
        coupon({ id: 'co_forever', duration: 'forever', appliesToProducts: ['prod_a', 'prod_b'] }),
      ]),
    )
    expect(finding.description).toContain('scoped to 2 products')
  })

  it('singularizes a one-product scope', () => {
    const [finding] = FOREVER_COUPON_STILL_VALID.check(
      snapWith([coupon({ id: 'co_forever', duration: 'forever', appliesToProducts: ['prod_a'] })]),
    )
    expect(finding.description).toContain('scoped to 1 product.')
  })

  it('treats an empty product list as unscoped, never "scoped to 0"', () => {
    // Stripe does not produce a restriction to zero products; printing
    // "scoped to 0 product(s)" would be a confusing claim to make at an operator.
    const [finding] = FOREVER_COUPON_STILL_VALID.check(
      snapWith([coupon({ id: 'co_forever', duration: 'forever', appliesToProducts: [] })]),
    )
    expect(finding.description).toContain('applies to ALL products')
    expect(finding.description).not.toContain('scoped to 0')
  })

  it('is clean when forever coupons are no longer valid, or region is null', () => {
    expect(
      FOREVER_COUPON_STILL_VALID.check(snapWith([coupon({ duration: 'forever', valid: false })])),
    ).toEqual([])
    expect(FOREVER_COUPON_STILL_VALID.check(snapWith(null))).toEqual([])
  })

  it("declares requires: ['coupons'] and derives to deep tier", () => {
    expect(FOREVER_COUPON_STILL_VALID.requires).toEqual(['coupons'])
    expect(isDeepRule(FOREVER_COUPON_STILL_VALID)).toBe(true)
  })
})

describe('coupon fix text — only what Stripe allows', () => {
  // A coupon update accepts only name, metadata and currency_options, so the fix
  // cannot be "set redeem_by / max_redemptions".
  it('every coupon rule tells the user to delete the coupon or deactivate promotion codes', () => {
    const findings = [
      ...HIGH_PERCENT_COUPON.check(snapWith([coupon({ percentOff: 100 })])),
      ...HIGH_AMOUNT_COUPON.check(snapWith([coupon({ amountOff: 90_000, currency: 'usd' })])),
      ...FOREVER_COUPON_STILL_VALID.check(snapWith([coupon({ duration: 'forever' })])),
    ]
    expect(findings).toHaveLength(3)
    for (const f of findings) {
      expect(f.remediation).toContain(
        'Delete the coupon (existing discounts stay) or deactivate its promotion codes.',
      )
      expect(f.remediation).not.toMatch(/\(set redeem_by|bound it \(redeem_by/)
    }
  })
})

describe('COUPON_RESTRICTED_TO_INACTIVE_PRODUCTS', () => {
  const price = (productId: string, active: boolean): SnapshotPrice => ({
    id: `price_${productId}`,
    active: true,
    taxBehavior: 'exclusive',
    currency: 'usd',
    unitAmount: 1000,
    type: 'recurring',
    recurring: { interval: 'month', intervalCount: 1 },
    nickname: null,
    lookupKey: null,
    customUnitAmount: null,
    currencyOptions: [],
    product: { id: productId, name: productId, active, defaultPrice: null },
  })
  const snap = (coupons: SnapshotCoupon[]) => ({
    ...snapWith(coupons),
    prices: [price('prod_old', false), price('prod_older', false), price('prod_live', true)],
  })

  it('fires low on a valid coupon whose products are all inactive', () => {
    const findings = COUPON_RESTRICTED_TO_INACTIVE_PRODUCTS.check(
      snap([coupon({ id: 'co_dead', appliesToProducts: ['prod_old', 'prod_older'] })]),
    )
    expect(findings).toHaveLength(1)
    expect(findings[0].severity).toBe('low')
    expect(findings[0].affectedResourceId).toBe('co_dead')
    expect(findings[0].description).toContain('2 products and all of them are inactive')
  })
  it('returns [] when any restricted product is active, or unknown to the audit', () => {
    expect(
      COUPON_RESTRICTED_TO_INACTIVE_PRODUCTS.check(
        snap([coupon({ appliesToProducts: ['prod_old', 'prod_live'] })]),
      ),
    ).toEqual([])
    expect(
      COUPON_RESTRICTED_TO_INACTIVE_PRODUCTS.check(
        snap([coupon({ appliesToProducts: ['prod_old', 'prod_unseen'] })]),
      ),
    ).toEqual([])
  })
  it('returns [] for an unscoped or invalid coupon, or a null region', () => {
    expect(
      COUPON_RESTRICTED_TO_INACTIVE_PRODUCTS.check(snap([coupon({ appliesToProducts: null })])),
    ).toEqual([])
    expect(
      COUPON_RESTRICTED_TO_INACTIVE_PRODUCTS.check(snap([coupon({ appliesToProducts: [] })])),
    ).toEqual([])
    expect(
      COUPON_RESTRICTED_TO_INACTIVE_PRODUCTS.check(
        snap([coupon({ valid: false, appliesToProducts: ['prod_old'] })]),
      ),
    ).toEqual([])
    expect(COUPON_RESTRICTED_TO_INACTIVE_PRODUCTS.check(snapWith(null))).toEqual([])
  })
  it('is a deep rule that also reads prices (for product active flags)', () => {
    expect(COUPON_RESTRICTED_TO_INACTIVE_PRODUCTS.requires).toEqual(['coupons', 'prices'])
    expect(isDeepRule(COUPON_RESTRICTED_TO_INACTIVE_PRODUCTS)).toBe(true)
  })
})
