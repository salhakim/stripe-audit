/**
 * stripe-audit — restricted-key creation deep link.
 *
 * `buildRestrictedKeyLink` returns the DOCUMENTED, STABLE contract for creating a
 * least-privilege read-only restricted API key (RAK): the dashboard entry URL plus
 * the exact 6 read scopes a base audit needs — Account, Webhook Endpoints,
 * Products, Prices, Customer Portal, Tax — and NOTHING else (zero over-scoping: no
 * Customers, Subscriptions, Charges, PaymentIntents, or write grants).
 *
 * Pure: a string/data builder. No key value, no network call.
 *
 * Design decision: no query-string prefill. Stripe documents per-resource
 * Read/Write/None selection in the create-RAK flow but NO query-param contract for
 * preselecting scopes (see https://docs.stripe.com/keys/restricted-api-keys —
 * no prefill param appears anywhere in §"Create a restricted API
 * key"). Reverse-engineering the live dashboard's unstable prefill is the rejected
 * path — deferred to a future release. The SEAM is the structured `{ url, scopes }`
 * return: a future *verified* prefill can extend the URL (or add a `prefillUrl`
 * field) without changing any caller. The onboarding panel and the
 * plain-language 401 path both render this.
 */

/** The exact 6 read scopes a base audit requires — least privilege, no more. */
export const RESTRICTED_KEY_READ_SCOPES = [
  'Account',
  'Webhook Endpoints',
  'Products',
  'Prices',
  'Customer Portal',
  'Tax',
] as const

/**
 * Stripe's own permission id for each scope name, from the API permissions reference
 * (https://docs.stripe.com/keys/permissions-reference). The key builder's search box
 * accepts these ids, so printing them removes any guessing about labels. `Account` has
 * no entry: the reference does not list a permission for `GET /v1/account`.
 */
export const PERMISSION_IDS: Readonly<Record<string, string>> = {
  'Webhook Endpoints': 'webhook_read',
  Products: 'product_read',
  Prices: 'plan_read',
  'Customer Portal': 'customer_portal_read',
  Tax: 'tax_settings_read',
  Subscriptions: 'subscription_read',
  'Billing Meters': 'billing_meter_read',
  Coupons: 'coupon_read',
  Events: 'event_read',
}

/**
 * What to tell someone before they grant a permission that reads more than the audit
 * keeps. An event holds a copy of the object it is about, and Stripe has no narrower
 * permission for delivery status, so granting it must be an informed choice.
 */
export const PERMISSION_NOTES: Readonly<Record<string, string>> = {
  Events: 'optional; events can include customer details',
}

/** The documented Stripe Dashboard entry for creating a restricted API key. */
export const DASHBOARD_APIKEYS_URL = 'https://dashboard.stripe.com/apikeys'

/** The restricted-key creation guidance: where to go + which scopes to grant Read. */
export interface RestrictedKeyLink {
  /** The stable dashboard URL (no query-string prefill — see module doc). */
  url: string
  /** The exact read scopes to grant (everything else: None). */
  scopes: readonly string[]
}

/** `Prices` → `Prices (plan_read)`; a name with no documented id is returned as is. */
export function describePermission(scope: string): string {
  const id = PERMISSION_IDS[scope]
  return id === undefined ? scope : `${scope} (${id})`
}

/**
 * Build the restricted-key creation link contract.
 *
 * @returns `{ url, scopes }` — the dashboard URL plus exactly the 6 read scopes.
 *   Pure and deterministic; handles no key value and makes no network call.
 */
export function buildRestrictedKeyLink(): RestrictedKeyLink {
  return { url: DASHBOARD_APIKEYS_URL, scopes: [...RESTRICTED_KEY_READ_SCOPES] }
}

// ─────────────────────────────────────────────────────────────────────────────
// Deep variant (security-sensitive: S1 live-key exposure, S4 over-broad scope)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The Dashboard permission NAMES for the deep (`--deep`) read scopes, on top of
 * the base 6 — the SINGLE source of truth for deep scope naming (extends the
 * base `{url, scopes}` seam; NO query-string prefill — Stripe
 * documents no such contract).
 *
 * Keys are the engine's deep `RuleScope` ids. Each name maps to a permission id in
 * {@link PERMISSION_IDS}, verified against Stripe's API permissions reference.
 * `event_destinations` shares `Webhook Endpoints`: `GET /v2/core/event_destinations`
 * is covered by `webhook_read`, so a base key can already read it.
 *
 * Radar is deliberately ABSENT: its verify-gate landed DROPPED
 * (the RADAR_SETUP_INTENTS readability verify-gate) — no radar read exists, so no
 * radar permission is ever requested (least privilege, S4).
 */
export const DEEP_SCOPE_PARAMS = {
  subscriptions: 'Subscriptions',
  meters: 'Billing Meters',
  event_destinations: 'Webhook Endpoints',
  coupons: 'Coupons',
  events: 'Events',
} as const

/** A deep `RuleScope` id that maps to a dashboard permission name. */
export type DeepScopeId = keyof typeof DEEP_SCOPE_PARAMS

/**
 * Build the DEEP restricted-key creation link contract: the same documented
 * dashboard URL plus base-6 AND deep read scope names (a 7th-scope-and-beyond
 * link). Pure — never embeds, logs, or echoes any key material (S1); requests
 * exactly the scopes the deep audit reads and nothing else (S4).
 */
export function buildDeepRestrictedKeyLink(): RestrictedKeyLink {
  return {
    url: DASHBOARD_APIKEYS_URL,
    // Set: a deep region can share a base permission (event destinations do).
    scopes: [
      ...new Set<string>([...RESTRICTED_KEY_READ_SCOPES, ...Object.values(DEEP_SCOPE_PARAMS)]),
    ],
  }
}
