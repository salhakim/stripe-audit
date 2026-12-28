import { describe, it, expect } from 'vitest'
import { isDeepRule } from '../../src/engine'
import type {
  RuleScope,
  SnapshotAccount,
  SnapshotPrice,
  SnapshotTaxSettings,
  SnapshotWebhookEndpoint,
  StripeAccountSnapshot,
} from '../../src/types'
import {
  configurationRules,
  DEFAULT_TAX_BEHAVIOR_UNSET,
  TAX_SETTINGS_PENDING,
  TAX_NO_ACTIVE_REGISTRATIONS,
  TAX_HEAD_OFFICE_INCOMPLETE,
  UNBRANDED_RECEIPTS,
  DEFAULT_ACCOUNT_TAX_IDS_MISSING,
  STATEMENT_DESCRIPTOR_MISSING,
} from '../../src/rules/configuration'
import { ALL_RULES } from '../../src/rules/index'
import { DROPPED_RULES } from '../../src/rules/dropped'

const BASE_REGIONS = new Set<RuleScope>([
  'account',
  'webhook_endpoints',
  'products',
  'prices',
  'billing_portal',
  'tax',
])

/** A fully-configured account (no config rule fires); override to trigger one. */
function acct(over: Partial<SnapshotAccount> = {}): SnapshotAccount {
  return {
    id: 'acct_1',
    defaultAccountTaxIds: ['txi_1'],
    statementDescriptor: 'ACME',
    branding: { icon: 'file_icon', logo: 'file_logo' },
    defaultAccountTaxIdsSet: true,
    chargesEnabled: true,
    requirements: null,
    ...over,
  }
}

function endpoint(): SnapshotWebhookEndpoint {
  return {
    id: 'we_1',
    url: 'https://example.com/hook',
    status: 'enabled',
    enabledEvents: ['*'],
    apiVersion: null,
    description: null,
  }
}

function makeSnapshot(over: Partial<StripeAccountSnapshot> = {}): StripeAccountSnapshot {
  return {
    auditScope: 'base',
    accountMode: 'test',
    livemode: false,
    account: acct(),
    webhookEndpoints: [],
    prices: [],
    portalConfigurations: [],
    taxSettings: {
      status: 'active',
      defaultTaxBehavior: 'exclusive',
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
    ...over,
  }
}

describe('configurationRules — requires contract', () => {
  it('every rule declares a non-empty requires over base regions ⊆ {account, tax, webhook_endpoints, prices}', () => {
    expect(configurationRules).toHaveLength(7)
    const allowed = new Set<RuleScope>(['account', 'tax', 'webhook_endpoints', 'prices'])
    for (const rule of configurationRules) {
      expect(rule.requires.length).toBeGreaterThan(0)
      for (const scope of rule.requires) {
        expect(allowed.has(scope)).toBe(true)
        expect(BASE_REGIONS.has(scope)).toBe(true)
      }
      expect(isDeepRule(rule)).toBe(false)
    }
  })
})

describe('TAX_SETTINGS_PENDING', () => {
  const tax = (status: 'active' | 'pending', provider = 'stripe') =>
    makeSnapshot({
      taxSettings: {
        status,
        defaultTaxBehavior: 'exclusive',
        provider,
        headOffice: null,
        hasActiveRegistration: true,
      },
    })

  it("fires once on status 'pending', the state of an account that never set up tax", () => {
    expect(TAX_SETTINGS_PENDING.check(tax('pending'))).toHaveLength(1)
  })
  it("is clean on status 'active' and on a refused region (null)", () => {
    expect(TAX_SETTINGS_PENDING.check(tax('active'))).toEqual([])
    expect(TAX_SETTINGS_PENDING.check(makeSnapshot({ taxSettings: null }))).toEqual([])
  })
  it('is clean when a third-party tax app is the provider', () => {
    for (const provider of ['avalara', 'anrok', 'sphere']) {
      expect(TAX_SETTINGS_PENDING.check(tax('pending', provider))).toEqual([])
    }
  })
})

describe('DEFAULT_TAX_BEHAVIOR_UNSET', () => {
  const unspecifiedPrice: SnapshotPrice = {
    id: 'price_1',
    active: true,
    taxBehavior: 'unspecified',
    currency: 'usd',
    unitAmount: 1000,
    type: 'recurring',
    recurring: { interval: 'month', intervalCount: 1 },
    nickname: null,
    lookupKey: 'pro',
    customUnitAmount: null,
    currencyOptions: [],
    product: { id: 'prod_1', name: 'Pro', active: true, defaultPrice: 'price_1' },
  }
  const noDefault = (status: 'active' | 'pending', provider = 'stripe') =>
    ({
      status,
      defaultTaxBehavior: null,
      provider,
      headOffice: null,
      hasActiveRegistration: true,
    }) as const

  it('fires when tax is active, defaultTaxBehavior is null, and an active price is unspecified', () => {
    const findings = DEFAULT_TAX_BEHAVIOR_UNSET.check(
      makeSnapshot({ taxSettings: noDefault('active'), prices: [unspecifiedPrice] }),
    )
    expect(findings).toHaveLength(1)
    expect(findings[0].description).toContain('Stripe Tax is active')
    expect(findings[0].description).toContain('1 active price leaves')
    expect(DEFAULT_TAX_BEHAVIOR_UNSET.requires).toEqual(['tax', 'prices'])
  })
  it('returns [] when every active price sets its own tax behavior', () => {
    const own = [
      { ...unspecifiedPrice, taxBehavior: 'exclusive' },
      { ...unspecifiedPrice, id: 'p2', active: false },
    ]
    expect(
      DEFAULT_TAX_BEHAVIOR_UNSET.check(
        makeSnapshot({ taxSettings: noDefault('active'), prices: own }),
      ),
    ).toEqual([])
  })
  it('returns [] when Stripe Tax is pending (tax is not being calculated)', () => {
    expect(
      DEFAULT_TAX_BEHAVIOR_UNSET.check(
        makeSnapshot({ taxSettings: noDefault('pending'), prices: [unspecifiedPrice] }),
      ),
    ).toEqual([])
  })
  it('names the third-party provider when one calculates tax', () => {
    const [finding] = DEFAULT_TAX_BEHAVIOR_UNSET.check(
      makeSnapshot({ taxSettings: noDefault('pending', 'anrok'), prices: [unspecifiedPrice] }),
    )
    expect(finding.description).toContain('Tax is calculated by anrok')
    expect(finding.description).not.toContain('Stripe Tax is set up')
  })
  it('returns [] when a default tax behavior is set, or when tax is not enabled', () => {
    expect(
      DEFAULT_TAX_BEHAVIOR_UNSET.check(
        makeSnapshot({
          taxSettings: {
            status: 'active',
            defaultTaxBehavior: 'inclusive',
            provider: 'stripe',
            headOffice: null,
            hasActiveRegistration: true,
          },
        }),
      ),
    ).toEqual([])
    expect(DEFAULT_TAX_BEHAVIOR_UNSET.check(makeSnapshot({ taxSettings: null }))).toEqual([])
  })
})

describe('UNBRANDED_RECEIPTS', () => {
  it('fires when both icon and logo are null', () => {
    expect(
      UNBRANDED_RECEIPTS.check(
        makeSnapshot({ account: acct({ branding: { icon: null, logo: null } }) }),
      ),
    ).toHaveLength(1)
  })
  it('returns [] when either icon or logo is set', () => {
    expect(
      UNBRANDED_RECEIPTS.check(
        makeSnapshot({ account: acct({ branding: { icon: 'x', logo: null } }) }),
      ),
    ).toEqual([])
  })
})

describe('DEFAULT_ACCOUNT_TAX_IDS_MISSING', () => {
  it('fires when defaultAccountTaxIdsSet is false', () => {
    expect(
      DEFAULT_ACCOUNT_TAX_IDS_MISSING.check(
        makeSnapshot({ account: acct({ defaultAccountTaxIdsSet: false }) }),
      ),
    ).toHaveLength(1)
  })
  it('returns [] when default account tax IDs are set', () => {
    expect(
      DEFAULT_ACCOUNT_TAX_IDS_MISSING.check(
        makeSnapshot({ account: acct({ defaultAccountTaxIdsSet: true }) }),
      ),
    ).toEqual([])
  })
})

describe('STATEMENT_DESCRIPTOR_MISSING', () => {
  it('fires when statementDescriptor is null', () => {
    expect(
      STATEMENT_DESCRIPTOR_MISSING.check(
        makeSnapshot({ account: acct({ statementDescriptor: null }) }),
      ),
    ).toHaveLength(1)
  })
  it('returns [] when a statement descriptor is set', () => {
    expect(
      STATEMENT_DESCRIPTOR_MISSING.check(
        makeSnapshot({ account: acct({ statementDescriptor: 'ACME' }) }),
      ),
    ).toEqual([])
  })
})

describe('EVENT_DESTINATIONS_NOT_AUDITED (retired in v0.4)', () => {
  // It only noted that base mode skipped event destinations. Base mode reads them
  // now, so the note could never be true.
  it('is no longer an active rule and is recorded in the dropped registry', () => {
    expect(ALL_RULES.some((r) => r.id === 'EVENT_DESTINATIONS_NOT_AUDITED')).toBe(false)
    const dropped = DROPPED_RULES.find((d) => d.id === 'EVENT_DESTINATIONS_NOT_AUDITED')
    expect(dropped?.category).toBe('low-value')
    expect(dropped?.evidence).toMatch(/^https:\/\/docs\.stripe\.com\//)
  })
})

describe('configuration findings — schema completeness', () => {
  it('every emitted finding is schema-complete', () => {
    const snap = makeSnapshot({
      account: acct({
        statementDescriptor: null,
        branding: { icon: null, logo: null },
        defaultAccountTaxIdsSet: false,
      }),
      taxSettings: null,
      webhookEndpoints: [endpoint()],
    })
    const findings = configurationRules.flatMap((r) => r.check(snap))
    expect(findings.length).toBeGreaterThan(0)
    for (const f of findings) {
      expect(f.ruleId).toBeTruthy()
      expect(f.title).toBeTruthy()
      expect(f.description).toBeTruthy()
      expect(f.remediation).toBeTruthy()
      expect(f.docsUrl).toMatch(/^https:\/\//)
      expect(f.category).toBe('configuration')
    }
  })
})

describe('TAX_NO_ACTIVE_REGISTRATIONS', () => {
  const tax = (over: Partial<SnapshotTaxSettings> = {}): SnapshotTaxSettings => ({
    status: 'active',
    defaultTaxBehavior: 'exclusive',
    provider: 'stripe',
    headOffice: { country: 'US', state: 'CA', postalCode: '94103' },
    hasActiveRegistration: false,
    ...over,
  })

  it('fires high when Stripe Tax is active and no registration is active, citing zero tax', () => {
    const findings = TAX_NO_ACTIVE_REGISTRATIONS.check(makeSnapshot({ taxSettings: tax() }))
    expect(findings).toHaveLength(1)
    expect(findings[0].severity).toBe('high')
    expect(findings[0].description).toContain('the calculation returns zero tax')
    expect(findings[0].docsUrl).toBe('https://docs.stripe.com/tax/registering')
  })
  it('returns [] when a registration is active, or the list could not be read (null)', () => {
    expect(
      TAX_NO_ACTIVE_REGISTRATIONS.check(
        makeSnapshot({ taxSettings: tax({ hasActiveRegistration: true }) }),
      ),
    ).toEqual([])
    expect(
      TAX_NO_ACTIVE_REGISTRATIONS.check(
        makeSnapshot({ taxSettings: tax({ hasActiveRegistration: null }) }),
      ),
    ).toEqual([])
  })
  it('returns [] when Stripe Tax is pending, or a third-party provider calculates tax', () => {
    expect(
      TAX_NO_ACTIVE_REGISTRATIONS.check(makeSnapshot({ taxSettings: tax({ status: 'pending' }) })),
    ).toEqual([])
    expect(
      TAX_NO_ACTIVE_REGISTRATIONS.check(
        makeSnapshot({ taxSettings: tax({ provider: 'avalara' }) }),
      ),
    ).toEqual([])
  })
  it('is a base rule over the tax region only (registrations need tax_settings_read too)', () => {
    expect(TAX_NO_ACTIVE_REGISTRATIONS.requires).toEqual(['tax'])
    expect(isDeepRule(TAX_NO_ACTIVE_REGISTRATIONS)).toBe(false)
  })
})

describe('TAX_HEAD_OFFICE_INCOMPLETE', () => {
  const office = (
    headOffice: SnapshotTaxSettings['headOffice'],
    over: Partial<SnapshotTaxSettings> = {},
  ) =>
    makeSnapshot({
      taxSettings: {
        status: 'active',
        defaultTaxBehavior: 'exclusive',
        provider: 'stripe',
        headOffice,
        hasActiveRegistration: true,
        ...over,
      },
    })

  it('fires on a US head office with only country and state, even with status active', () => {
    const [finding, ...rest] = TAX_HEAD_OFFICE_INCOMPLETE.check(
      office({ country: 'US', state: 'OR', postalCode: null }),
    )
    expect(rest).toEqual([])
    expect(finding.severity).toBe('medium')
    expect(finding.description).toContain('only a country and state (OR)')
    expect(finding.description).toContain('even when the settings report status active')
  })
  it('fires on a US head office with only a country, or a blank postal code', () => {
    expect(
      TAX_HEAD_OFFICE_INCOMPLETE.check(office({ country: 'US', state: null, postalCode: null }))[0]
        .description,
    ).toContain('only a country.')
    expect(
      TAX_HEAD_OFFICE_INCOMPLETE.check(office({ country: 'US', state: 'CA', postalCode: '  ' })),
    ).toHaveLength(1)
  })
  it('returns [] for a supported US address (postal code present) or a non-US head office', () => {
    expect(
      TAX_HEAD_OFFICE_INCOMPLETE.check(office({ country: 'US', state: null, postalCode: '97712' })),
    ).toEqual([])
    expect(
      TAX_HEAD_OFFICE_INCOMPLETE.check(office({ country: 'DE', state: null, postalCode: null })),
    ).toEqual([])
  })
  it('returns [] with no head office, or when a third-party provider calculates tax', () => {
    expect(TAX_HEAD_OFFICE_INCOMPLETE.check(office(null))).toEqual([])
    expect(
      TAX_HEAD_OFFICE_INCOMPLETE.check(
        office({ country: 'US', state: 'CA', postalCode: null }, { provider: 'anrok' }),
      ),
    ).toEqual([])
  })
})
