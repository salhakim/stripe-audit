/**
 * stripe-audit — canonical documentation URLs for findings.
 *
 * Every {@link Finding} carries a `docsUrl` pointing the operator at the Stripe
 * documentation that explains the misconfiguration. Centralizing the URLs here
 * (rather than inlining string literals across every rule) keeps them consistent,
 * greppable, and trivially updatable when Stripe reorganizes its docs. Rules cite
 * `DOCS.<topic>` via {@link buildFinding}; they never hand-write a URL.
 *
 * The set is shared across every rule cluster (webhooks, portal, pricing, tax,
 * security).
 */

/** Canonical Stripe doc URLs, keyed by audit topic. Stable public docs roots. */
export const DOCS = {
  // webhooks
  webhooks: 'https://docs.stripe.com/webhooks',
  webhookEndpoints: 'https://docs.stripe.com/api/webhook_endpoints',
  webhookVersioning: 'https://docs.stripe.com/webhooks/versioning',
  manageWebhooks: 'https://docs.stripe.com/events/manage-webhook-endpoints',
  undeliveredEvents:
    'https://docs.stripe.com/events/manage-webhook-endpoints#process-undelivered-events',
  // api version
  apiVersions: 'https://docs.stripe.com/upgrades',
  // customer portal
  customerPortal: 'https://docs.stripe.com/customer-management',
  portalConfiguration: 'https://docs.stripe.com/api/customer_portal/configuration',
  customerPortalIntegrate: 'https://docs.stripe.com/customer-management/integrate-customer-portal',
  // pricing / catalog
  prices: 'https://docs.stripe.com/api/prices',
  products: 'https://docs.stripe.com/api/products',
  managePrices: 'https://docs.stripe.com/products-prices/manage-prices',
  // tax
  tax: 'https://docs.stripe.com/tax',
  taxSettings: 'https://docs.stripe.com/api/tax/settings',
  taxSetup: 'https://docs.stripe.com/tax/set-up',
  taxBehavior: 'https://docs.stripe.com/tax/products-prices-tax-codes-tax-behavior',
  taxSettingsApi: 'https://docs.stripe.com/tax/settings-api',
  taxRegistrations: 'https://docs.stripe.com/tax/registering',
  // subscriptions (deep region)
  subscriptions: 'https://docs.stripe.com/api/subscriptions',
  billingMode: 'https://docs.stripe.com/billing/subscriptions/billing-mode',
  pauseSubscription: 'https://docs.stripe.com/billing/subscriptions/pause',
  pauseCollection: 'https://docs.stripe.com/billing/subscriptions/pause-payment',
  subscriptionsRequiringAttention:
    'https://docs.stripe.com/billing/subscriptions/manage-subscriptions-requiring-attention',
  revenueRecovery: 'https://docs.stripe.com/billing/revenue-recovery',
  pauseOnPaymentFailure:
    'https://docs.stripe.com/billing/revenue-recovery/smart-retries/pause-on-payment-failure',
  // coupons (deep region)
  coupons: 'https://docs.stripe.com/api/coupons',
  // event destinations (v2)
  eventDestinations: 'https://docs.stripe.com/events/how-events-work',
  // account / security
  account: 'https://docs.stripe.com/api/accounts',
  apiKeys: 'https://docs.stripe.com/keys',
  restrictedKeys: 'https://docs.stripe.com/keys/restricted-api-keys',
} as const

/** A valid key into the {@link DOCS} map. */
export type DocsTopic = keyof typeof DOCS
