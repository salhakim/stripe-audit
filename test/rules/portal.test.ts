import { describe, it, expect } from 'vitest'
import { isDeepRule } from '../../src/engine'
import type {
  RuleScope,
  SnapshotPortalConfiguration,
  SnapshotPrice,
  StripeAccountSnapshot,
} from '../../src/types'
import {
  portalRules,
  NO_CUSTOMER_PORTAL,
  PORTAL_PAYMENT_UPDATE_DISABLED,
  PORTAL_NO_CANCEL_FLOW,
  PORTAL_NO_INVOICE_HISTORY,
  PORTAL_NO_CUSTOMER_UPDATE,
  PORTAL_LOGIN_PAGE_DISABLED,
  PORTAL_PRORATION_NONE_ON_UPDATE,
  PORTAL_NO_RETURN_URL,
} from '../../src/rules/portal'

/** A fully-healthy DEFAULT portal config; override one flag to trigger a rule. */
function pc(over: Partial<SnapshotPortalConfiguration> = {}): SnapshotPortalConfiguration {
  return {
    id: 'bpc_1',
    isDefault: true,
    customerUpdate: true,
    invoiceHistory: true,
    paymentMethodUpdate: true,
    subscriptionCancel: true,
    subscriptionUpdate: true,
    loginPage: true,
    subscriptionUpdateProration: 'create_prorations',
    subscriptionUpdateAllowedUpdates: ['price', 'quantity'],
    defaultReturnUrl: 'https://example.com/account',
    ...over,
  }
}

/** An active price; recurring by default (the account sells subscriptions). */
function price(over: Partial<SnapshotPrice> = {}): SnapshotPrice {
  return {
    id: 'price_1',
    active: true,
    taxBehavior: 'exclusive',
    currency: 'usd',
    unitAmount: 1000,
    type: 'recurring',
    recurring: { interval: 'month', intervalCount: 1 },
    nickname: null,
    lookupKey: 'pro',
    customUnitAmount: null,
    currencyOptions: [],
    product: { id: 'prod_1', name: 'Pro', active: true, defaultPrice: 'price_1' },
    ...over,
  }
}

function makeSnapshot(
  configs: SnapshotPortalConfiguration[],
  prices: SnapshotPrice[] = [price()],
): StripeAccountSnapshot {
  return {
    auditScope: 'base',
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
    prices,
    portalConfigurations: configs,
    taxSettings: {
      status: 'active',
      defaultTaxBehavior: null,
      provider: 'stripe',
      headOffice: null,
      hasActiveRegistration: true,
    },
    subscriptionSummary: null,
    meters: null,
    thinEventDestinations: null,
    radarSettings: null,
    coupons: null,
    undeliveredEvents: null,
    scopeProbe: [],
    truncated: [],
  }
}

const BASE_REGIONS = new Set<RuleScope>([
  'account',
  'webhook_endpoints',
  'products',
  'prices',
  'billing_portal',
  'tax',
])

describe('portalRules — requires contract', () => {
  it('every rule declares requires over base regions including billing_portal', () => {
    expect(portalRules).toHaveLength(8)
    for (const rule of portalRules) {
      expect(rule.requires).toContain('billing_portal')
      for (const scope of rule.requires) expect(BASE_REGIONS.has(scope)).toBe(true)
      expect(isDeepRule(rule)).toBe(false)
    }
    // NO_CUSTOMER_PORTAL also reads prices (the recurring-price gate).
    expect(NO_CUSTOMER_PORTAL.requires).toEqual(['billing_portal', 'prices'])
  })
})

describe('NO_CUSTOMER_PORTAL', () => {
  it('fires once on an empty portalConfigurations array', () => {
    expect(NO_CUSTOMER_PORTAL.check(makeSnapshot([]))).toHaveLength(1)
  })

  it('fires once when no entry is the default (isDefault all false)', () => {
    expect(NO_CUSTOMER_PORTAL.check(makeSnapshot([pc({ isDefault: false })]))).toHaveLength(1)
  })

  it('returns [] on an account with no active recurring price (one-time sales only)', () => {
    const oneTime = price({ type: 'one_time', recurring: null })
    expect(NO_CUSTOMER_PORTAL.check(makeSnapshot([], [oneTime]))).toEqual([])
    expect(NO_CUSTOMER_PORTAL.check(makeSnapshot([], [price({ active: false })]))).toEqual([])
    expect(NO_CUSTOMER_PORTAL.check(makeSnapshot([], []))).toEqual([])
    expect(NO_CUSTOMER_PORTAL.check(makeSnapshot([], [oneTime, price()]))).toHaveLength(1)
  })

  it('returns [] when a default config exists, and carries an estimatedImpact when it fires', () => {
    expect(NO_CUSTOMER_PORTAL.check(makeSnapshot([pc({ isDefault: true })]))).toEqual([])
    const fired = NO_CUSTOMER_PORTAL.check(makeSnapshot([]))
    expect(fired[0].estimatedImpact).toBeTruthy()
    expect(fired[0].severity).toBe('high')
  })
})

describe('per-feature portal rules (evaluate the default config)', () => {
  const cases: Array<
    [typeof PORTAL_PAYMENT_UPDATE_DISABLED, Partial<SnapshotPortalConfiguration>, string]
  > = [
    [PORTAL_PAYMENT_UPDATE_DISABLED, { paymentMethodUpdate: false }, 'high'],
    [PORTAL_NO_CANCEL_FLOW, { subscriptionCancel: false }, 'medium'],
    [PORTAL_NO_INVOICE_HISTORY, { invoiceHistory: false }, 'medium'],
    [PORTAL_NO_CUSTOMER_UPDATE, { customerUpdate: false }, 'medium'],
    [PORTAL_LOGIN_PAGE_DISABLED, { loginPage: false }, 'low'],
  ]

  for (const [rule, disabledFlag, severity] of cases) {
    it(`${rule.id} fires on a default config with the feature off (severity ${severity})`, () => {
      const findings = rule.check(makeSnapshot([pc(disabledFlag)]))
      expect(findings).toHaveLength(1)
      expect(findings[0].severity).toBe(severity)
      expect(findings[0].affectedResourceId).toBe('bpc_1')
    })

    it(`${rule.id} returns [] on a fully-enabled default config`, () => {
      expect(rule.check(makeSnapshot([pc()]))).toEqual([])
    })

    it(`${rule.id} returns [] when there is no default config (NO_CUSTOMER_PORTAL owns that)`, () => {
      expect(rule.check(makeSnapshot([pc({ isDefault: false, ...disabledFlag })]))).toEqual([])
    })
  }
})

describe('PORTAL_PRORATION_NONE_ON_UPDATE', () => {
  it("fires when subscription updates are enabled but proration is 'none'", () => {
    const snap = makeSnapshot([
      pc({ subscriptionUpdate: true, subscriptionUpdateProration: 'none' }),
    ])
    expect(PORTAL_PRORATION_NONE_ON_UPDATE.check(snap)).toHaveLength(1)
  })

  it('returns [] when the portal allows no subscription change (empty default_allowed_updates)', () => {
    const snap = makeSnapshot([
      pc({
        subscriptionUpdate: true,
        subscriptionUpdateProration: 'none',
        subscriptionUpdateAllowedUpdates: [],
      }),
    ])
    expect(PORTAL_PRORATION_NONE_ON_UPDATE.check(snap)).toEqual([])
  })

  it("returns [] when proration is 'create_prorations', or when updates are disabled", () => {
    expect(
      PORTAL_PRORATION_NONE_ON_UPDATE.check(
        makeSnapshot([
          pc({ subscriptionUpdate: true, subscriptionUpdateProration: 'create_prorations' }),
        ]),
      ),
    ).toEqual([])
    expect(
      PORTAL_PRORATION_NONE_ON_UPDATE.check(
        makeSnapshot([pc({ subscriptionUpdate: false, subscriptionUpdateProration: 'none' })]),
      ),
    ).toEqual([])
  })
})

describe('portal findings — schema completeness', () => {
  it('every emitted finding is schema-complete', () => {
    const allOff = makeSnapshot([
      pc({
        paymentMethodUpdate: false,
        subscriptionCancel: false,
        invoiceHistory: false,
        customerUpdate: false,
        loginPage: false,
        subscriptionUpdate: true,
        subscriptionUpdateProration: 'none',
      }),
    ])
    const findings = portalRules.flatMap((r) => r.check(allOff))
    expect(findings.length).toBeGreaterThan(0)
    for (const f of findings) {
      expect(f.ruleId).toBeTruthy()
      expect(f.title).toBeTruthy()
      expect(f.description).toBeTruthy()
      expect(f.remediation).toBeTruthy()
      expect(f.docsUrl).toMatch(/^https:\/\//)
      expect(f.category).toBe('billing')
    }
  })
})

describe('PORTAL_NO_RETURN_URL', () => {
  it('fires low on a default portal with no default return URL, naming the session override', () => {
    const findings = PORTAL_NO_RETURN_URL.check(makeSnapshot([pc({ defaultReturnUrl: null })]))
    expect(findings).toHaveLength(1)
    expect(findings[0].severity).toBe('low')
    expect(findings[0].affectedResourceId).toBe('bpc_1')
    expect(findings[0].description).toContain('return_url')
  })
  it('treats a blank URL as unset', () => {
    expect(PORTAL_NO_RETURN_URL.check(makeSnapshot([pc({ defaultReturnUrl: '  ' })]))).toHaveLength(
      1,
    )
  })
  it('returns [] when the default has a return URL, or there is no default portal', () => {
    expect(PORTAL_NO_RETURN_URL.check(makeSnapshot([pc()]))).toEqual([])
    expect(
      PORTAL_NO_RETURN_URL.check(makeSnapshot([pc({ isDefault: false, defaultReturnUrl: null })])),
    ).toEqual([])
    expect(PORTAL_NO_RETURN_URL.check(makeSnapshot([]))).toEqual([])
  })
  it('is a base rule', () => {
    expect(PORTAL_NO_RETURN_URL.requires).toEqual(['billing_portal'])
    expect(isDeepRule(PORTAL_NO_RETURN_URL)).toBe(false)
  })
})
