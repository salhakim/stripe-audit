# stripe-audit rule catalog

Every rule stripe-audit ships: what it detects, why it costs you money or adds
risk, how to fix it, the read permission it needs, and Stripe's documentation.
`npx stripe-audit --explain <rule-id>` prints the same entry in a terminal. Every
rule is written and tested against Stripe API version `2026-12-16.endive`.

**Scope.** Each rule is either `base` or `deep`:

- **base** rules read the six default regions (account, webhook endpoints,
  products, prices, customer portal, tax settings) and run on every audit. They
  also read v2 event destinations, with the Webhook Endpoints permission; where
  Stripe does not serve that endpoint (HTTP 404), the rules that need it are
  skipped.
- **deep** rules also read subscriptions, billing meters or coupons, and run only
  under `npx stripe-audit --deep`.

**Refused permissions.** If the key cannot read a region, every rule that needs it is
listed as skipped (`scope-not-granted`). It is never reported as a finding or counted
as passed.

**Tuning thresholds.** Four rules accept a threshold in your
[config file](writing-plugins.md#registering-a-plugin):

```json
{
  "ruleOptions": {
    "WEBHOOK_TOO_MANY_ENDPOINTS": { "threshold": 20 },
    "WEBHOOK_API_VERSION_MISMATCH": { "threshold": 0 },
    "HIGH_PERCENT_COUPON": { "threshold": 75 },
    "HIGH_AMOUNT_COUPON": { "threshold": 100000 }
  }
}
```

**Known blind spot.** The audit reaches products through their prices, so a
product with no prices at all is invisible to it: `ALL_PRICES_INACTIVE` and
`DEFAULT_PRICE_MISSING_OR_INACTIVE` cannot flag one.

## Contents

- [Rules at a glance](#rules-at-a-glance)
- [Webhooks](#webhooks)
- [Billing & customer portal](#billing--customer-portal)
- [Pricing](#pricing)
- [Tax & account configuration](#tax--account-configuration)
- [Security & account health](#security--account-health)
- [Deep rules](#deep-rules---deep)
- [Rules deliberately not built](#rules-deliberately-not-built)

<!-- generated:rules:start — do not edit; run `npm run docs:rules` -->

## Rules at a glance

| Rule | Scope | Category | Severity |
|---|---|---|---|
| [`WEBHOOK_SELECT_ALL`](#webhook_select_all) | base | webhooks | medium |
| [`WEBHOOK_ENDPOINT_DISABLED`](#webhook_endpoint_disabled) | base | webhooks | high |
| [`WEBHOOK_TOO_MANY_ENDPOINTS`](#webhook_too_many_endpoints) | base | webhooks | low |
| [`WEBHOOK_DUPLICATE_URL`](#webhook_duplicate_url) | base | webhooks | medium |
| [`WEBHOOK_INSECURE_URL`](#webhook_insecure_url) | base | webhooks | high |
| [`WEBHOOK_SELECTION_REQUIRED_MISSED`](#webhook_selection_required_missed) | base | webhooks | high |
| [`WEBHOOK_TEST_ENDPOINT_IN_LIVE`](#webhook_test_endpoint_in_live) | base | webhooks | high |
| [`WEBHOOK_API_VERSION_MISMATCH`](#webhook_api_version_mismatch) | base | webhooks | medium |
| [`WEBHOOK_DELIVERIES_FAILING`](#webhook_deliveries_failing) | deep | webhooks | medium |
| [`NO_CUSTOMER_PORTAL`](#no_customer_portal) | base | billing | high |
| [`PORTAL_PAYMENT_UPDATE_DISABLED`](#portal_payment_update_disabled) | base | billing | high |
| [`PORTAL_NO_CANCEL_FLOW`](#portal_no_cancel_flow) | base | billing | medium |
| [`PORTAL_NO_INVOICE_HISTORY`](#portal_no_invoice_history) | base | billing | medium |
| [`PORTAL_NO_CUSTOMER_UPDATE`](#portal_no_customer_update) | base | billing | medium |
| [`PORTAL_LOGIN_PAGE_DISABLED`](#portal_login_page_disabled) | base | billing | low |
| [`PORTAL_PRORATION_NONE_ON_UPDATE`](#portal_proration_none_on_update) | base | billing | medium |
| [`PORTAL_NO_RETURN_URL`](#portal_no_return_url) | base | billing | low |
| [`PRICE_NO_LOOKUP_KEY`](#price_no_lookup_key) | base | pricing | low |
| [`ALL_PRICES_INACTIVE`](#all_prices_inactive) | base | pricing | medium |
| [`PRICE_ZERO_AMOUNT`](#price_zero_amount) | base | pricing | medium |
| [`DEFAULT_PRICE_MISSING_OR_INACTIVE`](#default_price_missing_or_inactive) | base | pricing | low |
| [`MULTIPLE_ACTIVE_PRICES_PER_PRODUCT`](#multiple_active_prices_per_product) | base | pricing | low |
| [`PRICE_TAX_BEHAVIOR_UNSPECIFIED`](#price_tax_behavior_unspecified) | base | pricing | medium |
| [`CUSTOM_UNIT_AMOUNT_NO_MINIMUM`](#custom_unit_amount_no_minimum) | base | pricing | medium |
| [`CROSS_CURRENCY_PRICES`](#cross_currency_prices) | base | pricing | low |
| [`DEFAULT_TAX_BEHAVIOR_UNSET`](#default_tax_behavior_unset) | base | configuration | medium |
| [`TAX_SETTINGS_PENDING`](#tax_settings_pending) | base | configuration | medium |
| [`TAX_NO_ACTIVE_REGISTRATIONS`](#tax_no_active_registrations) | base | configuration | high |
| [`TAX_HEAD_OFFICE_INCOMPLETE`](#tax_head_office_incomplete) | base | configuration | medium |
| [`UNBRANDED_RECEIPTS`](#unbranded_receipts) | base | configuration | low |
| [`DEFAULT_ACCOUNT_TAX_IDS_MISSING`](#default_account_tax_ids_missing) | base | configuration | low |
| [`STATEMENT_DESCRIPTOR_MISSING`](#statement_descriptor_missing) | base | configuration | medium |
| [`TEST_KEY_DETECTED_LIVE`](#test_key_detected_live) | base | security | high |
| [`LIVE_KEY_DETECTED_TEST`](#live_key_detected_test) | base | security | high |
| [`RESTRICTED_KEY_PERMISSION_PROBE`](#restricted_key_permission_probe) | base | security | info |
| [`ACCOUNT_CHARGES_DISABLED`](#account_charges_disabled) | base | security | high |
| [`ACCOUNT_REQUIREMENTS_DUE`](#account_requirements_due) | base | security | high |
| [`BILLING_MODE_NOT_MIGRATED`](#billing_mode_not_migrated) | deep | billing | low |
| [`TRIAL_WITHOUT_PAYMENT_COLLECTION`](#trial_without_payment_collection) | deep | billing | medium |
| [`SUBSCRIPTIONS_PAST_DUE_ACCUMULATING`](#subscriptions_past_due_accumulating) | deep | billing | low |
| [`SUBSCRIPTION_COLLECTION_PAUSED`](#subscription_collection_paused) | deep | billing | medium |
| [`SUBSCRIPTIONS_PAUSED`](#subscriptions_paused) | deep | billing | low |
| [`SUBSCRIPTION_INVOICE_FINALIZATION_FAILED`](#subscription_invoice_finalization_failed) | deep | billing | high |
| [`PAUSE_ON_FAILURE_WILL_CANCEL`](#pause_on_failure_will_cancel) | deep | billing | medium |
| [`METER_ERROR_NOT_MONITORED`](#meter_error_not_monitored) | deep | billing | high |
| [`HIGH_PERCENT_COUPON`](#high_percent_coupon) | deep | pricing | medium |
| [`HIGH_AMOUNT_COUPON`](#high_amount_coupon) | deep | pricing | medium |
| [`FOREVER_COUPON_STILL_VALID`](#forever_coupon_still_valid) | deep | pricing | medium |
| [`COUPON_RESTRICTED_TO_INACTIVE_PRODUCTS`](#coupon_restricted_to_inactive_products) | deep | pricing | low |

---

## Webhooks

### WEBHOOK_SELECT_ALL
Webhook endpoint subscribes to all events · `medium` · `base`

- **What:** An enabled endpoint subscribes to all event types (`*`).
- **Why it matters:** Stripe recommends against it: every event on the account is
  sent to your server, which puts undue load on it, and the subscription no longer
  documents which events your handler depends on.
- **How to fix:** Subscribe the endpoint to the explicit list of events it
  handles. Reserve `*` for debugging.
- **Permission:** Webhook Endpoints (`webhook_read`)
- **Docs:** https://docs.stripe.com/webhooks

### WEBHOOK_ENDPOINT_DISABLED
Webhook endpoint is disabled · `high` · `base`

- **What:** An endpoint is `disabled` and no enabled endpoint serves the same URL
  path. (An old endpoint left disabled after a version upgrade is not flagged:
  that is how Stripe's upgrade guide ends.)
- **Why it matters:** Stripe makes no delivery attempts to a disabled endpoint, so
  any handler that relied on it receives nothing. Stripe also disables an endpoint
  by itself when its deliveries keep failing for several days.
- **How to fix:** Check that the receiver returns a 2xx status, then re-enable the
  endpoint, or delete it if it is obsolete so it no longer reads as a coverage
  gap.
- **Permission:** Webhook Endpoints (`webhook_read`)
- **Docs:** https://docs.stripe.com/events/manage-webhook-endpoints

### WEBHOOK_TOO_MANY_ENDPOINTS
Unusually many enabled webhook endpoints · `low` · `base`

- **What:** The number of enabled endpoints exceeds an advisory threshold (default
  10; tune with `ruleOptions.WEBHOOK_TOO_MANY_ENDPOINTS.threshold` in the config
  file).
- **Why it matters:** A sprawl of endpoints is hard to keep version-consistent and
  often signals stale test or integration endpoints left in place. (Stripe's own
  limit is 16 event destinations per account, webhook endpoints included.)
- **How to fix:** Audit the endpoint list and remove any that are no longer
  needed. To tune this advisory, set
  `ruleOptions.WEBHOOK_TOO_MANY_ENDPOINTS.threshold` in your stripe-audit config.
- **Permission:** Webhook Endpoints (`webhook_read`)
- **Docs:** https://docs.stripe.com/api/webhook_endpoints

### WEBHOOK_DUPLICATE_URL
Duplicate webhook endpoint URL · `medium` · `base`

- **What:** Two or more enabled endpoints deliver to the same URL.
- **Why it matters:** Duplicate endpoints double-deliver every event and usually
  mean a forgotten copy is still live.
- **How to fix:** Consolidate to a single endpoint per URL and delete the
  duplicates, or give each a distinct URL if duplication is intentional.
- **Permission:** Webhook Endpoints (`webhook_read`)
- **Docs:** https://docs.stripe.com/api/webhook_endpoints

### WEBHOOK_INSECURE_URL
Insecure (non-HTTPS) webhook URL in live mode · `high` · `base`

- **What:** A live-mode endpoint uses a non-`https://` scheme.
- **Why it matters:** Stripe requires HTTPS for live-mode endpoints, so this one
  cannot receive live events, and any payload sent over plain HTTP could be read
  or altered in transit.
- **How to fix:** Serve the receiver over HTTPS with a valid certificate and
  update the endpoint URL to an `https://` origin.
- **Permission:** Webhook Endpoints (`webhook_read`)
- **Docs:** https://docs.stripe.com/webhooks

### WEBHOOK_SELECTION_REQUIRED_MISSED
Billing-critical webhook events are not subscribed · `high` · `base`

- **What:** The account has at least one active recurring price, and no enabled
  endpoint subscribes to the billing-critical events (`invoice.payment_failed`,
  `invoice.payment_action_required`, `customer.subscription.deleted`).
- **Why it matters:** Without these, failed payments and cancellations never reach
  your systems, so churn and dunning go unhandled. Events received through a v2
  event destination (including EventBridge and Event Grid) count too, but only
  from a destination whose `events_from` includes `@self` or is unset; one that
  only relays connected-account events does not see this account's invoices.
- **How to fix:** Subscribe at least one enabled endpoint to each billing-critical
  event (invoice.payment_failed, invoice.payment_action_required,
  customer.subscription.deleted).
- **Permission:** Webhook Endpoints (`webhook_read`), Prices (`plan_read`)
- **Docs:** https://docs.stripe.com/webhooks

### WEBHOOK_TEST_ENDPOINT_IN_LIVE
Test/local webhook endpoint on a live account · `high` · `base`

- **What:** A live-account endpoint targets a local or tunnel host (e.g.
  `localhost`, `ngrok`, `*.test`).
- **Why it matters:** Live events are being routed to a development target — they
  will be lost in production.
- **How to fix:** Point live endpoints at a production HTTPS origin. Use test-mode
  keys and local tunnels for development, never the live account.
- **Permission:** Webhook Endpoints (`webhook_read`)
- **Docs:** https://docs.stripe.com/webhooks

### WEBHOOK_API_VERSION_MISMATCH
Webhook endpoint pinned to an outdated API version · `medium` · `base`

- **What:** An enabled endpoint is pinned more than one *major* Stripe API release
  behind the latest the audit knows (tune with
  `ruleOptions.WEBHOOK_API_VERSION_MISMATCH.threshold` in the config file).
  Monthly releases within a major are non-breaking, so they never trip it.
- **Why it matters:** Each major can contain breaking changes, so the event shapes
  the endpoint receives drift from newer integration code.
- **How to fix:** An existing endpoint's API version cannot be changed. Create a
  second endpoint at the new version, run both in parallel while you confirm your
  handler, then disable the old one. Or move to thin events, which are not
  versioned.
- **Permission:** Webhook Endpoints (`webhook_read`)
- **Docs:** https://docs.stripe.com/webhooks/versioning

## Billing & customer portal

### NO_CUSTOMER_PORTAL
No default customer portal configured · `high` · `base`

- **What:** No portal configuration exists, or none is marked `is_default`, on an
  account with at least one active recurring price. (An account that only takes
  one-time payments is not flagged.)
- **Why it matters:** Customers cannot self-serve plan changes, cancellations,
  invoices, or card updates — every change becomes a support ticket and
  expired-card churn goes unrecovered.
- **How to fix:** Create a billing portal configuration and mark it the default in
  the Stripe Dashboard (Settings → Billing → Customer portal).
- **Permission:** Customer Portal (`customer_portal_read`), Prices (`plan_read`)
- **Docs:** https://docs.stripe.com/customer-management

### PORTAL_PAYMENT_UPDATE_DISABLED
Customer portal: payment method update disabled · `high` · `base`

- **What:** The default portal disables payment-method updates.
- **Why it matters:** Customers with an expiring or failing card cannot fix it
  themselves — a leading cause of involuntary churn.
- **How to fix:** Enable "Customer can update their payment methods" on the
  default portal configuration.
- **Permission:** Customer Portal (`customer_portal_read`)
- **Docs:** https://docs.stripe.com/customer-management

### PORTAL_NO_CANCEL_FLOW
Customer portal: no self-serve cancellation · `medium` · `base`

- **What:** The default portal disables subscription cancellation.
- **Why it matters:** Forcing cancellations through support frustrates customers
  and risks chargebacks and disputes.
- **How to fix:** Enable "Customer can cancel subscriptions" on the default portal
  configuration.
- **Permission:** Customer Portal (`customer_portal_read`)
- **Docs:** https://docs.stripe.com/customer-management

### PORTAL_NO_INVOICE_HISTORY
Customer portal: invoice history hidden · `medium` · `base`

- **What:** The default portal hides invoice history.
- **Why it matters:** Customers cannot self-serve receipts and billing records — a
  recurring support burden.
- **How to fix:** Enable "Customer can view their invoice history" on the default
  portal configuration.
- **Permission:** Customer Portal (`customer_portal_read`)
- **Docs:** https://docs.stripe.com/customer-management

### PORTAL_NO_CUSTOMER_UPDATE
Customer portal: customer detail updates disabled · `medium` · `base`

- **What:** The default portal disables customer-detail updates (email, address,
  tax id).
- **Why it matters:** Customers cannot keep their billing information current.
- **How to fix:** Enable "Customer can update their information" on the default
  portal configuration.
- **Permission:** Customer Portal (`customer_portal_read`)
- **Docs:** https://docs.stripe.com/customer-management

### PORTAL_LOGIN_PAGE_DISABLED
Customer portal: hosted login page disabled · `low` · `base`

- **What:** The default portal has the hosted login page turned off.
- **Why it matters:** There is no shareable self-serve URL — every portal visit
  must be deep-linked from your app.
- **How to fix:** Enable the hosted login page on the default portal configuration
  if you want a standalone portal URL.
- **Permission:** Customer Portal (`customer_portal_read`)
- **Docs:** https://docs.stripe.com/customer-management

### PORTAL_PRORATION_NONE_ON_UPDATE
Customer portal: plan changes skip proration · `medium` · `base`

- **What:** The default portal allows subscription updates, lets customers change
  at least one thing (`default_allowed_updates` is not empty), and sets proration
  to `none`.
- **Why it matters:** Mid-cycle upgrades are not charged the prorated difference,
  leaking revenue on every in-portal plan change.
- **How to fix:** Set the portal's subscription-update proration behavior to
  'create_prorations' (or 'always_invoice') so upgrades are billed correctly.
- **Permission:** Customer Portal (`customer_portal_read`)
- **Docs:** https://docs.stripe.com/customer-management

### PORTAL_NO_RETURN_URL
Customer portal: no default return link · `low` · `base`

- **What:** The default portal configuration has no `default_return_url`.
- **Why it matters:** With it blank, the portal doesn't show the "Return to" link,
  so customers have no way back to your site, unless every portal session you
  create passes its own `return_url` (which the audit cannot see).
- **How to fix:** Set a default redirect link on the default portal configuration
  (Settings → Billing → Customer portal), or pass return_url whenever you create a
  portal session.
- **Permission:** Customer Portal (`customer_portal_read`)
- **Docs:** https://docs.stripe.com/customer-management/integrate-customer-portal

## Pricing

### PRICE_NO_LOOKUP_KEY
Active recurring price has no lookup key · `low` · `base`

- **What:** An active recurring price has no `lookup_key`.
- **Why it matters:** Referencing prices by raw id is brittle — a `lookup_key`
  lets you swap the underlying price without a code change.
- **How to fix:** Assign a stable lookup_key to the price so your integration
  references it by key, not id.
- **Permission:** Prices (`plan_read`)
- **Docs:** https://docs.stripe.com/products-prices/manage-prices

### ALL_PRICES_INACTIVE
Active product has no active price · `medium` · `base`

- **What:** An active product has prices, but every one of them is inactive.
- **Why it matters:** The product cannot be bought by price ID: Stripe does not
  let an inactive price be added to new invoices or subscriptions. Prices created
  inline with `price_data` are always inactive, so an integration that prices
  inline produces this on purpose.
- **How to fix:** If customers should buy this product by price ID, activate a
  price for it. If it is no longer sold, archive the product. If you price it
  inline with `price_data`, suppress this rule.
- **Permission:** Products (`product_read`), Prices (`plan_read`)
- **Docs:** https://docs.stripe.com/products-prices/manage-prices

### PRICE_ZERO_AMOUNT
Active price set to zero · `medium` · `base`

- **What:** An active price has a unit amount of exactly `0` (distinct from a
  `null`/tiered amount).
- **Why it matters:** If this is not an intentional free tier, the product is
  being given away.
- **How to fix:** Confirm the zero amount is intentional; otherwise set a non-zero
  unit amount.
- **Permission:** Prices (`plan_read`)
- **Docs:** https://docs.stripe.com/products-prices/manage-prices

### DEFAULT_PRICE_MISSING_OR_INACTIVE
Product default price is inactive · `low` · `base`

- **What:** An active product's `default_price` points at an inactive price. A
  product with no default price is normal (API-created products have none) and is
  not flagged; the rule ID keeps its old name.
- **Why it matters:** Stripe requires the default price to be active, and anything
  that reads `default_price` gets a price that cannot be added to new invoices or
  subscriptions.
- **How to fix:** Set the product default price to one of its active prices, or
  archive the product if it is no longer sold.
- **Permission:** Products (`product_read`), Prices (`plan_read`)
- **Docs:** https://docs.stripe.com/products-prices/manage-prices

### MULTIPLE_ACTIVE_PRICES_PER_PRODUCT
Multiple active prices for the same product and cadence · `low` · `base`

- **What:** More than one active price exists for the same product, currency,
  billing cadence and amount. Prices with different amounts are not duplicates,
  and neither are a fixed price and a pay-what-you-want price.
- **Why it matters:** Stripe allows this, but identical active prices make it
  unclear which one new customers should get, and code that looks a price up by
  product can pick either.
- **How to fix:** If the duplicates are not intentional, archive the extras and
  give the one you keep a lookup_key. Keep any you still need for existing
  subscribers active.
- **Permission:** Products (`product_read`), Prices (`plan_read`)
- **Docs:** https://docs.stripe.com/products-prices/manage-prices

### PRICE_TAX_BEHAVIOR_UNSPECIFIED
Active price has unspecified tax behavior · `medium` · `base`

- **What:** Tax is calculated on the account (Stripe Tax status `active`, or a
  third-party tax provider), an active price has `tax_behavior` unspecified,
  **and** the account has no default tax behavior. With a default set, Stripe
  applies it to the price and there is nothing to fix. One finding per price.
- **Why it matters:** Stripe Tax needs one or the other to know whether the amount
  already includes tax.
- **How to fix:** Set a default tax behavior in your Stripe Tax settings; it
  covers every price that leaves its own unspecified. To treat one price
  differently, set its tax_behavior to 'inclusive' or 'exclusive' (this cannot be
  changed later).
- **Permission:** Prices (`plan_read`), Tax (`tax_settings_read`)
- **Docs:** https://docs.stripe.com/tax/products-prices-tax-codes-tax-behavior

### CUSTOM_UNIT_AMOUNT_NO_MINIMUM
Customer-chosen price has no minimum · `medium` · `base`

- **What:** A customer-chosen (`custom_unit_amount`) price sets no minimum.
- **Why it matters:** Customers can pay arbitrarily little — including effectively
  nothing.
- **How to fix:** Set a minimum on the custom unit amount so pay-what-you-want has
  a floor.
- **Permission:** Prices (`plan_read`)
- **Docs:** https://docs.stripe.com/products-prices/manage-prices

### CROSS_CURRENCY_PRICES
Product mixes multi-currency mechanisms · `low` · `base`

- **What:** A product has active prices in multiple base currencies and also uses
  `currency_options` for currencies other than a price's own.
- **Why it matters:** Mixing per-currency Price objects with on-price
  `currency_options` makes "which price applies" ambiguous and easy to
  misconfigure.
- **How to fix:** Pick one multi-currency mechanism per product — either separate
  Price objects per currency, or a single price with currency_options.
- **Permission:** Products (`product_read`), Prices (`plan_read`)
- **Docs:** https://docs.stripe.com/products-prices/manage-prices

## Tax & account configuration

### DEFAULT_TAX_BEHAVIOR_UNSET
No default tax behavior set · `medium` · `base`

- **What:** Tax is calculated on the account (Stripe Tax status `active`, or a
  third-party tax provider), the tax settings have no default tax behavior, and at
  least one active price leaves its own `tax_behavior` unspecified.
- **Why it matters:** Those prices cannot be taxed until one of the two is set.
- **How to fix:** Set a default tax behavior in your Stripe Tax settings. Stripe
  recommends Automatic, which is exclusive for USD and CAD and inclusive for every
  other currency.
- **Permission:** Tax (`tax_settings_read`), Prices (`plan_read`)
- **Docs:** https://docs.stripe.com/tax/products-prices-tax-codes-tax-behavior

### TAX_SETTINGS_PENDING
Stripe Tax setup incomplete · `medium` · `base`

- **What:** Stripe Tax status is `pending`: required settings, such as your head
  office address, are missing. Not raised when a third-party tax app (Avalara,
  Anrok, Sphere) is the account's tax provider.
- **Why it matters:** Stripe cannot calculate tax yet. If you owe tax on these
  sales and nothing else calculates it, the liability builds up unnoticed.
- **How to fix:** Add your head office address (and a preset product tax code) in
  Settings → Tax to move the status to active. If you handle tax outside Stripe,
  suppress this rule.
- **Permission:** Tax (`tax_settings_read`)
- **Docs:** https://docs.stripe.com/tax/set-up

### TAX_NO_ACTIVE_REGISTRATIONS
Stripe Tax is active with no active registration · `high` · `base`

- **What:** Stripe Tax status is `active` (provider `stripe`), but `GET
  /v1/tax/registrations?status=active` returns nothing. Read with the same
  `tax_settings_read` permission; skipped if the list cannot be read.
- **Why it matters:** Stripe only collects tax where you are registered. Without a
  registration in the customer's location, the calculation returns zero tax, so
  every taxed sale charges 0 tax.
- **How to fix:** Add a registration for each place you are registered to collect
  tax (Tax → Locations in the Dashboard, or the Registrations API). A scheduled
  registration starts collecting on its start date. If you're not registered
  anywhere yet, use Stripe's threshold monitoring to see where you need to.
- **Permission:** Tax (`tax_settings_read`)
- **Docs:** https://docs.stripe.com/tax/registering

### TAX_HEAD_OFFICE_INCOMPLETE
US head office address has no postal code · `medium` · `base`

- **What:** The Stripe Tax head office is in the US with only a country, or a
  country and state, and no postal code. Not raised for a third-party tax
  provider.
- **Why it matters:** Stripe supports a full address or a country and postal code.
  With only a country and state it can't calculate tax for US customers, even when
  the settings report status `active`.
- **How to fix:** Add at least the postal code to the head office address
  (Settings → Tax, or head_office[address][postal_code] on the Tax Settings API).
  A full street address gives the most precise result.
- **Permission:** Tax (`tax_settings_read`)
- **Docs:** https://docs.stripe.com/tax/settings-api

### UNBRANDED_RECEIPTS
Account branding not configured · `low` · `base`

- **What:** The account has neither a branding icon nor a logo.
- **Why it matters:** Receipts, invoices, and the customer portal render unbranded
  — eroding trust and increasing dispute risk.
- **How to fix:** Upload a branding icon and/or logo in the Stripe Dashboard
  (Settings → Branding).
- **Permission:** Account
- **Docs:** https://docs.stripe.com/api/accounts

### DEFAULT_ACCOUNT_TAX_IDS_MISSING
No default account tax IDs on invoices · `low` · `base`

- **What:** No default account tax ids are set.
- **Why it matters:** Your business tax registration number does not appear on
  invoices — a compliance gap in many jurisdictions.
- **How to fix:** Set default account tax IDs in your invoice settings so they
  appear on every invoice.
- **Permission:** Account
- **Docs:** https://docs.stripe.com/api/accounts

### STATEMENT_DESCRIPTOR_MISSING
No statement descriptor configured · `medium` · `base`

- **What:** No statement descriptor is set on the account.
- **Why it matters:** Charges may appear on customer card statements without a
  recognizable name — a leading cause of "I don't recognize this charge" disputes
  and chargebacks.
- **How to fix:** Set a clear statement descriptor in the Stripe Dashboard
  (Settings → Public details / Payments).
- **Permission:** Account
- **Docs:** https://docs.stripe.com/api/accounts

## Security & account health

### TEST_KEY_DETECTED_LIVE
Test-mode key against live data · `high` · `base`

- **What:** The audit key has a test prefix but account responses report
  `livemode=true`.
- **Why it matters:** The key/environment is misconfigured — test tooling may be
  operating on real production data.
- **How to fix:** Confirm which environment you intend to audit and use a key
  whose prefix matches it.
- **Permission:** Account
- **Docs:** https://docs.stripe.com/keys

### LIVE_KEY_DETECTED_TEST
Live-mode key against test data · `high` · `base`

- **What:** The audit key has a live prefix but account responses report
  `livemode=false`.
- **Why it matters:** The key/environment is mismatched — results will not reflect
  your production configuration.
- **How to fix:** Use a key whose prefix matches the environment you intend to
  audit.
- **Permission:** Account
- **Docs:** https://docs.stripe.com/keys

### RESTRICTED_KEY_PERMISSION_PROBE
Restricted key is missing read scopes · `info` · `base`

- **What:** The audit key could not read one or more of the six default read
  regions, so those rules were skipped.
- **Why it matters:** The audit is partial. (This is expected if you intentionally
  scoped the key narrower than the six read regions.)
- **How to fix:** Grant the key read access to the regions it could not read for a
  complete audit, or accept the reduced coverage.
- **Permission:** Account
- **Docs:** https://docs.stripe.com/keys/restricted-api-keys

### ACCOUNT_CHARGES_DISABLED
Account cannot create charges · `high` · `base`

- **What:** The account reports it cannot currently create charges.
- **Why it matters:** Every payment attempt will fail until this is resolved —
  usually an onboarding or verification gap.
- **How to fix:** Complete account onboarding / verification in the Stripe
  Dashboard so charges are enabled.
- **Permission:** Account
- **Docs:** https://docs.stripe.com/api/accounts

### ACCOUNT_REQUIREMENTS_DUE
Account has outstanding requirements · `high` · `base`

- **What:** Stripe reports outstanding account requirements (currently due, or a
  disabled reason).
- **Why it matters:** Unmet requirements can disable charges or payouts,
  interrupting revenue.
- **How to fix:** Submit the outstanding requirements in the Stripe Dashboard
  before they disable the account.
- **Permission:** Account
- **Docs:** https://docs.stripe.com/api/accounts

## Deep rules (`--deep`)

Deep rules read subscriptions, billing meters, coupons or undelivered events, and
run only under `npx stripe-audit --deep` with the matching read permissions
granted (see the [scopes reference](scopes-reference.md)). In a base run they are
listed in the report's skipped section, never counted as passed.

### WEBHOOK_DELIVERIES_FAILING
Webhook events are not being delivered · `medium` · `deep`

- **What:** Events created 3 to 10 days ago were never delivered, and Stripe's
  automatic retries (up to 3 days in live mode) are over. Only event types that
  one of the account's own endpoints or destinations subscribes to are counted.
  The audit reads one page of up to 100 events and keeps only a count per event
  type (tune with `ruleOptions.WEBHOOK_DELIVERIES_FAILING.threshold` in the config
  file; default 0).
- **Why it matters:** Your systems never heard about those changes, and Stripe
  disables an endpoint whose deliveries keep failing for several days. This rule
  can fire days before that happens.
- **How to fix:** Open the endpoint under Workbench → Webhooks to see the failed
  deliveries and the response your server gave. Make the handler return a 2xx
  status before doing slow work, then process the missed events by listing them
  with `delivery_success=false`. Delete the endpoint if nothing uses it.
- **Permission:** Webhook Endpoints (`webhook_read`), Events (`event_read`)
- **Docs:** https://docs.stripe.com/events/manage-webhook-endpoints#process-undelivered-events

### BILLING_MODE_NOT_MIGRATED
Subscriptions not migrated to flexible billing mode · `low` · `deep`

- **What:** One or more subscriptions still run `billing_mode` `'classic'`.
- **Why it matters:** Stripe keeps classic for backward compatibility and
  recommends flexible, which has more accurate proration and newer features (some,
  such as pausing a subscription, need it). Migration is not required.
- **How to fix:** Migrate subscriptions with POST /v1/subscriptions/:id/migrate
  (billing_mode.type=flexible), or from the Dashboard. A regular subscription
  update cannot change billing_mode, and a migration cannot be reversed, so test
  proration on one subscription first. Subscriptions with an active schedule can
  only be migrated through the API.
- **Permission:** Subscriptions (`subscription_read`)
- **Docs:** https://docs.stripe.com/billing/subscriptions/billing-mode

### TRIAL_WITHOUT_PAYMENT_COLLECTION
Trials end without collecting payment · `medium` · `deep`

- **What:** One or more trialing subscriptions have no payment method on the
  subscription and `trial_settings.end_behavior.missing_payment_method` set to
  `cancel` or `pause`. The customer's own default payment method is not visible to
  the audit, so some of these may still be covered.
- **Why it matters:** When such a trial ends with no payment method attached,
  Stripe cancels or pauses the subscription instead of raising an invoice. The
  conversion is lost silently — there is no failed payment, no dunning, and
  nothing for revenue recovery to retry.
- **How to fix:** Set trial_settings.end_behavior.missing_payment_method to
  'create_invoice' so the trial ends with a collectible invoice and enters
  dunning, or require a payment method up front (Checkout or a SetupIntent at
  trial signup) so the trial can convert automatically.
- **Permission:** Subscriptions (`subscription_read`)
- **Docs:** https://docs.stripe.com/api/subscriptions

### SUBSCRIPTIONS_PAST_DUE_ACCUMULATING
Subscriptions accumulating in past_due or unpaid · `low` · `deep`

- **What:** Subscriptions are sitting in `past_due` (an invoice payment failed) or
  `unpaid` (the retry schedule ran out).
- **Why it matters:** An unpaid balance is revenue you already earned and have not
  collected. This is a state, not proof of a misconfiguration — some `past_due` is
  normal while dunning runs — so the finding is advisory and asks you to verify
  the settings behind it rather than asserting a fault. The retry policy itself is
  Dashboard-only and not readable by this audit (see `SMART_RETRIES_DISABLED`
  under Dropped rules).
- **How to fix:** Check Billing > Revenue recovery > Retries in the Dashboard:
  confirm Smart Retries (or a custom schedule) is enabled, that failed-payment
  emails are on, and that the end-of-retry behavior (cancel / mark unpaid / leave
  past_due) matches your intent. Enable the customer portal payment-method update
  so customers can self-serve a fix.
- **Permission:** Subscriptions (`subscription_read`)
- **Docs:** https://docs.stripe.com/billing/revenue-recovery

### SUBSCRIPTION_COLLECTION_PAUSED
Subscriptions with payment collection paused · `medium` · `deep`

- **What:** Subscriptions carry `pause_collection`, so Stripe is not collecting
  payment on them. The finding says how many have no `resumes_at` date.
- **Why it matters:** No status filter shows this. Stripe leaves the status
  unchanged and the customer keeps access. With no `resumes_at`, collection stays
  off until someone unsets it by hand. (The separate `paused` status, which also
  stops invoices, is `SUBSCRIPTIONS_PAUSED`.)
- **How to fix:** Review each paused subscription: confirm the pause is still
  intentional and that it has a resumes_at date rather than running open-ended.
  Resume collection by updating the subscription with pause_collection unset.
- **Permission:** Subscriptions (`subscription_read`)
- **Docs:** https://docs.stripe.com/billing/subscriptions/pause-payment

### SUBSCRIPTIONS_PAUSED
Subscriptions paused and not invoicing · `low` · `deep`

- **What:** Subscriptions have status `paused`. The finding breaks them down by
  the reason Stripe records: retries ran out, the first renewal payment failed, a
  trial ended with no payment method, or someone paused it.
- **Why it matters:** Stripe generates no invoices for a paused subscription, so
  there is no failed payment and nothing to retry. Accounts can now pause
  automatically after a payment failure, so lost revenue can sit here instead of
  in `past_due`. Advisory: some pauses are intentional.
- **How to fix:** Review the paused subscriptions in the Dashboard. For those
  paused by a failed payment or a trial with no card, ask the customer for a
  payment method and resume. Handle customer.subscription.paused so your app
  removes access while nothing is billed.
- **Permission:** Subscriptions (`subscription_read`)
- **Docs:** https://docs.stripe.com/billing/subscriptions/pause

### SUBSCRIPTION_INVOICE_FINALIZATION_FAILED
Subscription invoices failing to finalize · `high` · `deep`

- **What:** Subscriptions whose latest invoice failed to finalize
  (`collection_details.requires_attention`).
- **Why it matters:** The invoice stays a draft that cannot be paid, but the
  subscription stays `active`. The customer can keep using a service you are not
  charging for.
- **How to fix:** In the Dashboard, filter Subscriptions by "Requires attention"
  and open each failed invoice to see its error. Fix the cause, then finalize the
  invoice. Subscribe to invoice.finalization_failed so the next one alerts you.
- **Permission:** Subscriptions (`subscription_read`)
- **Docs:** https://docs.stripe.com/billing/subscriptions/manage-subscriptions-requiring-attention

### PAUSE_ON_FAILURE_WILL_CANCEL
Pause on payment failure will cancel unpausable subscriptions · `medium` · `deep`

- **What:** *Inferred.* Some subscriptions are paused with reason
  `first_payment_failure` or `final_payment_failure`, so the account pauses on
  payment failure (the setting itself is Dashboard-only). Some active, past-due or
  trialing subscriptions can't be paused: classic billing mode, `send_invoice`, an
  attached schedule, or a billing schedule. Counts only.
- **Why it matters:** When Stripe can't pause after the first failure, the
  subscription stays `past_due`. When it can't pause after the final failure,
  Stripe cancels the subscription instead.
- **How to fix:** Make the subscriptions pausable: migrate classic ones to
  flexible billing mode, switch send_invoice ones to charge_automatically, and use
  a pause schedule (or release the schedule) where one is attached. Or, if
  canceling them is intended, no change is needed. Check the setting under Billing
  → Revenue recovery.
- **Permission:** Subscriptions (`subscription_read`)
- **Docs:** https://docs.stripe.com/billing/revenue-recovery/smart-retries/pause-on-payment-failure

### METER_ERROR_NOT_MONITORED
Meter error reports are not monitored · `high` · `deep`

- **What:** Active billing meters exist but no enabled event destination that
  receives this account's own events (`events_from` includes `@self` or is unset)
  listens for `v1.billing.meter.error_report_triggered` (or `*`).
- **Why it matters:** Meter events that fail validation are silently dropped —
  unrecorded usage is unbilled revenue, and nothing alerts you.
- **How to fix:** Create (or enable) an event destination subscribed to
  'v1.billing.meter.error_report_triggered', with events_from including @self, and
  wire it to your alerting, so failed meter events surface instead of silently
  costing revenue.
- **Permission:** Billing Meters (`billing_meter_read`), Webhook Endpoints
  (`webhook_read`)
- **Docs:** https://docs.stripe.com/events/how-events-work

### HIGH_PERCENT_COUPON
Valid coupon with a giveaway-level percent discount · `medium` · `deep`

- **What:** A still-redeemable coupon takes ≥90% off (threshold tunable via
  `ruleOptions`).
- **Why it matters:** A leaked or forgotten giveaway-grade coupon silently erases
  revenue on every invoice it touches.
- **How to fix:** Delete the coupon (existing discounts stay) or deactivate its
  promotion codes. A coupon cannot be edited to add redeem_by or max_redemptions
  after it is created; only its name, metadata and currency_options can change.
  Keep steep discounts on short-lived, single-use promotion codes instead.
- **Permission:** Coupons (`coupon_read`)
- **Docs:** https://docs.stripe.com/api/coupons

### HIGH_AMOUNT_COUPON
Valid coupon with a giveaway-level fixed discount · `medium` · `deep`

- **What:** A still-redeemable coupon takes a large fixed amount off, in its own
  currency or any of its `currency_options` (default ≥ 50 000 in the currency's
  smallest unit: 500.00 USD, or ¥50,000 since JPY has no decimals; threshold
  tunable via `ruleOptions`).
- **Why it matters:** A leaked or forgotten large fixed discount silently erases
  revenue on every invoice it touches. The threshold is absolute and not converted
  between currencies — Stripe has no coupon→price linkage to size it against, so
  tune it to your pricing.
- **How to fix:** Delete the coupon (existing discounts stay) or deactivate its
  promotion codes. A coupon cannot be edited to add redeem_by or max_redemptions
  after it is created; only its name, metadata and currency_options can change.
  Keep steep discounts on short-lived, single-use promotion codes instead.
- **Permission:** Coupons (`coupon_read`)
- **Docs:** https://docs.stripe.com/api/coupons

### FOREVER_COUPON_STILL_VALID
Forever-duration coupon is still valid · `medium` · `deep`

- **What:** A coupon with `duration 'forever'` is still redeemable.
- **Why it matters:** Once applied it discounts every invoice for that customer
  indefinitely — each new redemption is a permanent revenue reduction. The finding
  also states the coupon's blast radius from `applies_to.products`: either
  "applies to ALL products in the catalog" (unscoped, the default) or "scoped to N
  products". The linkage is product-level only — Stripe has no coupon→price
  linkage, which is why `COUPON_FOREVER_ON_ALL_PRICES` is a permanent non-goal.
- **How to fix:** If the forever discount is not intentional: Delete the coupon
  (existing discounts stay) or deactivate its promotion codes. A coupon cannot be
  edited to add redeem_by or max_redemptions after it is created; only its name,
  metadata and currency_options can change. For future promotions, create coupons
  with duration 'once' or 'repeating'.
- **Permission:** Coupons (`coupon_read`)
- **Docs:** https://docs.stripe.com/api/coupons

### COUPON_RESTRICTED_TO_INACTIVE_PRODUCTS
Valid coupon restricted to inactive products · `low` · `deep`

- **What:** A still-valid coupon whose `applies_to.products` are all inactive. A
  product the audit cannot see (no price in the price list) counts as unknown,
  never inactive. Also reads `prices` for each product's status.
- **Why it matters:** The coupon discounts nothing a customer can buy, so a
  promotion built on it gives no discount.
- **How to fix:** Point the promotion at a coupon scoped to products you still
  sell (applies_to cannot be edited after a coupon is created), or reactivate the
  product. If the coupon is retired, delete it.
- **Permission:** Coupons (`coupon_read`), Prices (`plan_read`)
- **Docs:** https://docs.stripe.com/api/coupons

## Rules deliberately not built

Considered and dropped. Each has a category, the lever that would change the
verdict: `api-gap` means the data is not in the API under any key, so only a
Stripe change moves it; `scope-gated` means it is readable but in a region this
audit does not fetch; `low-value` means the rule would not earn its place (it
duplicates a shipped rule, or its condition cannot occur). `npx stripe-audit
--explain <rule-id>` explains these too.

| Rule | Category | Why not | Evidence |
|---|---|---|---|
| `RADAR_SETUP_INTENTS_NOT_ENABLED` | api-gap | Radar SetupIntent screening is a Dashboard toggle with no API object to read | [link](https://support.stripe.com/questions/radar-for-setup-intents) |
| `WEBHOOK_NO_SIGNING_SECRET` | api-gap | The endpoint object carries `secret`, but it is populated only at creation — later reads omit it, so presence cannot be checked | [link](https://docs.stripe.com/api/webhook_endpoints/object) |
| `WEBHOOK_NO_RETRY_EVIDENCE` | api-gap | Retry and idempotency evidence lives in request logs, which no restricted key can read | [link](https://docs.stripe.com/api/v2/core/event_destinations/object) |
| `SMART_RETRIES_DISABLED` | api-gap | The retry schedule is configured only in the Dashboard (Billing > Revenue recovery > Retries); no object exposes it | [link](https://docs.stripe.com/billing/revenue-recovery/smart-retries) |
| `SUBSCRIPTION_DEFAULT_INCOMPLETE` | api-gap | There is no account-level subscription default to audit — the behavior is chosen per subscription at creation | [link](https://docs.stripe.com/api/subscriptions/object) |
| `NO_RECEIPT_EMAIL` | api-gap | account.settings.invoices exposes only default_account_tax_ids and hosted_payment_method_save — no receipt-email configuration | [link](https://docs.stripe.com/api/accounts/object) |
| `INVOICE_FOOTER_EMPTY` | api-gap | account.settings.invoices has no footer field; the fields the original spec named do not exist on the object | [link](https://docs.stripe.com/api/accounts/object) |
| `API_VERSION_OUTDATED` | api-gap | Starting in v12 stripe-node always sends a Stripe-Version header, so the account's own default version is never observable through this client | [link](https://docs.stripe.com/api/versioning) |
| `API_VERSION_NOT_PINNED` | api-gap | Whether other integrations pin a version is visible only in request logs | [link](https://docs.stripe.com/api/versioning) |
| `STRIPE_VERSION_ECHO` | low-value | lastResponse.apiVersion only echoes the version this audit itself pinned, so a check on it can never fail | [link](https://docs.stripe.com/api/versioning) |
| `COUPON_FOREVER_ON_ALL_PRICES` | low-value | Coupon scoping is product-level via applies_to.products (there is no price-level linkage), and FOREVER_COUPON_STILL_VALID already reports that blast radius on every forever coupon | [link](https://docs.stripe.com/api/coupons/object) |
| `CUSTOMER_DEFAULT_CURRENCY_MISSING` | low-value | account.default_currency is a non-nullable string, so it is always present — the condition the rule would flag cannot occur | [link](https://docs.stripe.com/api/accounts/object) |
| `EVENT_DESTINATIONS_NOT_AUDITED` | low-value | Retired: it only noted that base mode skipped v2 event destinations. The default audit now reads them with the same webhook_read permission | [link](https://docs.stripe.com/api/v2/core/event-destinations/list) |
| `TAX_NOT_ENABLED` | low-value | Stripe returns tax settings for every account, so "absent" never occurs — an account that never set up tax reads status pending, which TAX_SETTINGS_PENDING reports | [link](https://docs.stripe.com/api/tax/settings/object) |
| `INVOICE_WINDOW_NOT_USED` | scope-gated | Invoice-level settings are readable, but the audit fetches no invoices region (base: account, webhooks, event destinations, prices, portal, tax; deep: subscriptions, meters, coupons) | [docs/scopes-reference.md](scopes-reference.md) |

<!-- generated:rules:end -->

## Related documentation

- [README](../README.md): install, restricted-key setup and CI.
- [Scopes reference](scopes-reference.md): every permission the tool asks for,
  which rules need it, and what it never requests.
- [Output and exit codes](output.md): the JSON report and how to tell a partial
  audit.
- [Changelog](../CHANGELOG.md): releases and the Stripe API version each targets.
