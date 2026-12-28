/**
 * stripe-audit — tax / account-configuration rule cluster.
 *
 * Pure `(snapshot) => Finding[]` rules over the `tax`, `account` and `prices` base
 * regions, re-grounded against the v1 rule-readability audit and the Stripe docs
 * (tax Settings and Account API objects; the tax setup guide).
 * EVENT_DESTINATIONS_NOT_AUDITED was retired in v0.4 when base mode started reading
 * event destinations (see `dropped.ts`).
 *
 * `taxSettings` is null only when the `tax` scope was refused, in which case the
 * engine skips these rules. Stripe returns the settings object for every account, so
 * "tax was never set up" is `status: 'pending'`, not null. `taxSettings.status` is
 * the enum active|pending (never a boolean). Since v0.4 the tax region also carries
 * the head-office address and whether any registration is active (the registrations
 * list needs the same `tax_settings_read` permission). Every rule's `requires` is a
 * base region, so the cluster derives to base tier.
 */
import { defineRule } from '../define-rule'
import type { Rule } from '../types'
import { buildFinding } from './_finding'
import { DOCS } from './_docs'
import { taxIsCalculated } from './_shared'

/**
 * Tax is calculated (Stripe Tax `active`, or a third-party provider), no default
 * tax behavior is set, AND at least one active price leaves its own tax behavior
 * unspecified. When every price sets its own behavior the default is never used.
 */
export const DEFAULT_TAX_BEHAVIOR_UNSET: Rule = defineRule({
  id: 'DEFAULT_TAX_BEHAVIOR_UNSET',
  name: 'No default tax behavior set',
  severity: 'medium',
  category: 'configuration',
  requires: ['tax', 'prices'],
  check: (snapshot) => {
    const tax = snapshot.taxSettings
    if (tax === null || tax.defaultTaxBehavior !== null || !taxIsCalculated(tax)) return []
    const unspecified = snapshot.prices.filter(
      (p) => p.active && (p.taxBehavior === null || p.taxBehavior === 'unspecified'),
    ).length
    if (unspecified === 0) return []
    const calculator =
      tax.provider === 'stripe' ? 'Stripe Tax is active' : `Tax is calculated by ${tax.provider}`
    return [
      buildFinding(DEFAULT_TAX_BEHAVIOR_UNSET, {
        title: 'No default tax behavior configured',
        description:
          `${calculator}, but the account has no default tax behavior, and ${unspecified} active ` +
          `price${unspecified === 1 ? ' leaves' : 's leave'} tax_behavior unspecified. Tax cannot be ` +
          'calculated on those prices until one or the other is set.',
        remediation:
          'Set a default tax behavior in your Stripe Tax settings. Stripe recommends Automatic, which is exclusive for USD and CAD and inclusive for every other currency.',
        docsUrl: DOCS.taxBehavior,
        affectedResourceId: null,
        affectedResourceType: 'tax_settings',
      }),
    ]
  },
})

/**
 * Stripe Tax cannot calculate (status === 'pending'). Not raised when a third-party
 * tax app is the account's provider: that app does the calculation.
 */
export const TAX_SETTINGS_PENDING: Rule = defineRule({
  id: 'TAX_SETTINGS_PENDING',
  name: 'Stripe Tax setup incomplete',
  severity: 'medium',
  category: 'configuration',
  requires: ['tax'],
  check: (snapshot) => {
    const tax = snapshot.taxSettings
    if (tax === null || tax.status !== 'pending' || tax.provider !== 'stripe') return []
    return [
      buildFinding(TAX_SETTINGS_PENDING, {
        title: 'Stripe Tax is not ready to calculate tax',
        description:
          'Stripe Tax status is pending: required settings such as your head office address are missing, so Stripe cannot calculate tax. If you owe tax on these sales and nothing else calculates it, the liability builds up unnoticed.',
        remediation:
          'Add your head office address (and a preset product tax code) in Settings → Tax to move the status to active. If you handle tax outside Stripe, suppress this rule.',
        docsUrl: DOCS.taxSetup,
        affectedResourceId: null,
        affectedResourceType: 'tax_settings',
      }),
    ]
  },
})

/**
 * Stripe Tax is active but no tax registration is: "Without a registration in the
 * customer's location, the calculation returns zero tax" (tax/set-up). A third-party
 * provider keeps its own registrations, so only provider `stripe` is judged. An
 * unreadable registrations list (null) is never a finding.
 */
export const TAX_NO_ACTIVE_REGISTRATIONS: Rule = defineRule({
  id: 'TAX_NO_ACTIVE_REGISTRATIONS',
  name: 'Stripe Tax is active with no active registration',
  severity: 'high',
  category: 'configuration',
  requires: ['tax'],
  check: (snapshot) => {
    const tax = snapshot.taxSettings
    if (tax === null || tax.status !== 'active' || tax.provider !== 'stripe') return []
    if (tax.hasActiveRegistration !== false) return []
    return [
      buildFinding(TAX_NO_ACTIVE_REGISTRATIONS, {
        title: 'Stripe Tax is active but no tax registration is',
        description:
          "Stripe Tax is set up, but the account has no active tax registration. Stripe only collects tax where you are registered: without a registration in the customer's location, the calculation returns zero tax. Every taxed checkout, invoice and subscription is charging 0 tax.",
        remediation:
          "Add a registration for each place you are registered to collect tax (Tax → Locations in the Dashboard, or the Registrations API). A scheduled registration starts collecting on its start date. If you're not registered anywhere yet, use Stripe's threshold monitoring to see where you need to.",
        docsUrl: DOCS.taxRegistrations,
        affectedResourceId: null,
        affectedResourceType: 'tax_settings',
        estimatedImpact:
          'Tax you owe on every sale goes uncollected until a registration is active.',
      }),
    ]
  },
})

/**
 * A US head office with no postal code. Stripe supports a full address or country +
 * postal code; "We can't calculate tax for US customers with only country + state
 * code" (tax/settings-api). A settings object can read `active` with such an address,
 * so status alone does not prove it is usable. Only provider `stripe` is judged.
 */
export const TAX_HEAD_OFFICE_INCOMPLETE: Rule = defineRule({
  id: 'TAX_HEAD_OFFICE_INCOMPLETE',
  name: 'US head office address has no postal code',
  severity: 'medium',
  category: 'configuration',
  requires: ['tax'],
  check: (snapshot) => {
    const tax = snapshot.taxSettings
    if (tax === null || tax.provider !== 'stripe') return []
    const office = tax.headOffice
    if (office === null || office.country !== 'US') return []
    if (office.postalCode !== null && office.postalCode.trim() !== '') return []
    const has = office.state ? `only a country and state (${office.state})` : 'only a country'
    return [
      buildFinding(TAX_HEAD_OFFICE_INCOMPLETE, {
        title: 'US head office address cannot be used to calculate tax',
        description: `The Stripe Tax head office is in the US but has ${has}. Stripe supports a full address or a country and postal code; with only a country and state it can't calculate tax for US customers, even when the settings report status active.`,
        remediation:
          'Add at least the postal code to the head office address (Settings → Tax, or head_office[address][postal_code] on the Tax Settings API). A full street address gives the most precise result.',
        docsUrl: DOCS.taxSettingsApi,
        affectedResourceId: null,
        affectedResourceType: 'tax_settings',
      }),
    ]
  },
})

/** Account branding has neither icon nor logo — receipts and the portal look unbranded. */
export const UNBRANDED_RECEIPTS: Rule = defineRule({
  id: 'UNBRANDED_RECEIPTS',
  name: 'Account branding not configured',
  severity: 'low',
  category: 'configuration',
  requires: ['account'],
  check: (snapshot) => {
    const { icon, logo } = snapshot.account.branding
    if (icon !== null || logo !== null) return []
    return [
      buildFinding(UNBRANDED_RECEIPTS, {
        title: 'Account branding (icon/logo) not configured',
        description:
          'The account has neither a branding icon nor a logo, so receipts, invoices, and the customer portal render unbranded — eroding trust and increasing dispute risk.',
        remediation:
          'Upload a branding icon and/or logo in the Stripe Dashboard (Settings → Branding).',
        docsUrl: DOCS.account,
        affectedResourceId: snapshot.account.id || null,
        affectedResourceType: 'account',
      }),
    ]
  },
})

/** No default account tax IDs set for invoices. */
export const DEFAULT_ACCOUNT_TAX_IDS_MISSING: Rule = defineRule({
  id: 'DEFAULT_ACCOUNT_TAX_IDS_MISSING',
  name: 'No default account tax IDs on invoices',
  severity: 'low',
  category: 'configuration',
  requires: ['account'],
  check: (snapshot) => {
    if (snapshot.account.defaultAccountTaxIdsSet) return []
    return [
      buildFinding(DEFAULT_ACCOUNT_TAX_IDS_MISSING, {
        title: 'No default account tax IDs configured for invoices',
        description:
          'No default account tax IDs are set, so your business tax registration number does not appear on invoices — a compliance gap in many jurisdictions.',
        remediation:
          'Set default account tax IDs in your invoice settings so they appear on every invoice.',
        docsUrl: DOCS.account,
        affectedResourceId: snapshot.account.id || null,
        affectedResourceType: 'account',
      }),
    ]
  },
})

/** No statement descriptor configured — charges show an unrecognizable descriptor. */
export const STATEMENT_DESCRIPTOR_MISSING: Rule = defineRule({
  id: 'STATEMENT_DESCRIPTOR_MISSING',
  name: 'No statement descriptor configured',
  severity: 'medium',
  category: 'configuration',
  requires: ['account'],
  check: (snapshot) => {
    if (snapshot.account.statementDescriptor !== null) return []
    return [
      buildFinding(STATEMENT_DESCRIPTOR_MISSING, {
        title: 'No statement descriptor configured',
        description:
          'No statement descriptor is set, so charges may appear on customer card statements without a recognizable name — a leading cause of "I don’t recognize this charge" disputes and chargebacks.',
        remediation:
          'Set a clear statement descriptor in the Stripe Dashboard (Settings → Public details / Payments).',
        docsUrl: DOCS.account,
        affectedResourceId: snapshot.account.id || null,
        affectedResourceType: 'account',
      }),
    ]
  },
})

/** The tax/config rule cluster, in stable order. Aggregated into ALL_RULES by `index.ts`. */
export const configurationRules: Rule[] = [
  DEFAULT_TAX_BEHAVIOR_UNSET,
  TAX_SETTINGS_PENDING,
  TAX_NO_ACTIVE_REGISTRATIONS,
  TAX_HEAD_OFFICE_INCOMPLETE,
  UNBRANDED_RECEIPTS,
  DEFAULT_ACCOUNT_TAX_IDS_MISSING,
  STATEMENT_DESCRIPTOR_MISSING,
]
