/**
 * stripe-audit — the rule catalog: what each built-in rule checks, why it matters,
 * how to fix it, and where Stripe documents it.
 *
 * One owner for that text. `--explain`, `--list-rules --output json`, the MCP
 * `explain_rule` tool, `llms-full.txt` and `docs/rules.md` all render from here.
 * `test/rules/catalog.test.ts` keeps it honest: every rule has an entry, and each
 * `fix` and `docsUrl` equals what the rule's own findings print (one rule builds
 * its remediation at run time and is exempt from the `fix` match: see
 * `DYNAMIC_FIX`).
 *
 * Text is Markdown-light: backticks mark identifiers. Keep each field one
 * paragraph; the renderers wrap it.
 */

/** The documentation for one rule. */
export interface RuleDoc {
  /** The condition the rule detects. */
  what: string
  /** Why the condition costs revenue or creates risk. */
  why: string
  /** The action that clears the finding; equals the finding's `remediation`. */
  fix: string
  /** Stripe's documentation for the fix; equals the finding's `docsUrl`. */
  docsUrl: string
}

/** Rules whose finding remediation names run-time values, so `fix` is the general form. */
export const DYNAMIC_FIX: ReadonlySet<string> = new Set(['RESTRICTED_KEY_PERMISSION_PROBE'])

/** Every built-in rule's documentation, in registry order. */
export const RULE_DOCS: Readonly<Record<string, RuleDoc>> = {
  WEBHOOK_SELECT_ALL: {
    what: 'An enabled endpoint subscribes to all event types (`*`).',
    why: 'Stripe recommends against it: every event on the account is sent to your server, which puts undue load on it, and the subscription no longer documents which events your handler depends on.',
    fix: 'Subscribe the endpoint to the explicit list of events it handles. Reserve `*` for debugging.',
    docsUrl: 'https://docs.stripe.com/webhooks',
  },
  WEBHOOK_ENDPOINT_DISABLED: {
    what: "An endpoint is `disabled` and no enabled endpoint serves the same URL path. (An old endpoint left disabled after a version upgrade is not flagged: that is how Stripe's upgrade guide ends.)",
    why: 'Stripe makes no delivery attempts to a disabled endpoint, so any handler that relied on it receives nothing. Stripe also disables an endpoint by itself when its deliveries keep failing for several days.',
    fix: 'Check that the receiver returns a 2xx status, then re-enable the endpoint, or delete it if it is obsolete so it no longer reads as a coverage gap.',
    docsUrl: 'https://docs.stripe.com/events/manage-webhook-endpoints',
  },
  WEBHOOK_TOO_MANY_ENDPOINTS: {
    what: 'The number of enabled endpoints exceeds an advisory threshold (default 10; tune with `ruleOptions.WEBHOOK_TOO_MANY_ENDPOINTS.threshold` in the config file).',
    why: "A sprawl of endpoints is hard to keep version-consistent and often signals stale test or integration endpoints left in place. (Stripe's own limit is 16 event destinations per account, webhook endpoints included.)",
    fix: 'Audit the endpoint list and remove any that are no longer needed. To tune this advisory, set `ruleOptions.WEBHOOK_TOO_MANY_ENDPOINTS.threshold` in your stripe-audit config.',
    docsUrl: 'https://docs.stripe.com/api/webhook_endpoints',
  },
  WEBHOOK_DUPLICATE_URL: {
    what: 'Two or more enabled endpoints deliver to the same URL.',
    why: 'Duplicate endpoints double-deliver every event and usually mean a forgotten copy is still live.',
    fix: 'Consolidate to a single endpoint per URL and delete the duplicates, or give each a distinct URL if duplication is intentional.',
    docsUrl: 'https://docs.stripe.com/api/webhook_endpoints',
  },
  WEBHOOK_INSECURE_URL: {
    what: 'A live-mode endpoint uses a non-`https://` scheme.',
    why: 'Stripe requires HTTPS for live-mode endpoints, so this one cannot receive live events, and any payload sent over plain HTTP could be read or altered in transit.',
    fix: 'Serve the receiver over HTTPS with a valid certificate and update the endpoint URL to an `https://` origin.',
    docsUrl: 'https://docs.stripe.com/webhooks',
  },
  WEBHOOK_SELECTION_REQUIRED_MISSED: {
    what: 'The account has at least one active recurring price, and no enabled endpoint subscribes to the billing-critical events (`invoice.payment_failed`, `invoice.payment_action_required`, `customer.subscription.deleted`).',
    why: "Without these, failed payments and cancellations never reach your systems, so churn and dunning go unhandled. Events received through a v2 event destination (including EventBridge and Event Grid) count too, but only from a destination whose `events_from` includes `@self` or is unset; one that only relays connected-account events does not see this account's invoices.",
    fix: 'Subscribe at least one enabled endpoint to each billing-critical event (invoice.payment_failed, invoice.payment_action_required, customer.subscription.deleted).',
    docsUrl: 'https://docs.stripe.com/webhooks',
  },
  WEBHOOK_TEST_ENDPOINT_IN_LIVE: {
    what: 'A live-account endpoint targets a local or tunnel host (e.g. `localhost`, `ngrok`, `*.test`).',
    why: 'Live events are being routed to a development target — they will be lost in production.',
    fix: 'Point live endpoints at a production HTTPS origin. Use test-mode keys and local tunnels for development, never the live account.',
    docsUrl: 'https://docs.stripe.com/webhooks',
  },
  WEBHOOK_API_VERSION_MISMATCH: {
    what: 'An enabled endpoint is pinned more than one *major* Stripe API release behind the latest the audit knows (tune with `ruleOptions.WEBHOOK_API_VERSION_MISMATCH.threshold` in the config file). Monthly releases within a major are non-breaking, so they never trip it.',
    why: 'Each major can contain breaking changes, so the event shapes the endpoint receives drift from newer integration code.',
    fix: "An existing endpoint's API version cannot be changed. Create a second endpoint at the new version, run both in parallel while you confirm your handler, then disable the old one. Or move to thin events, which are not versioned.",
    docsUrl: 'https://docs.stripe.com/webhooks/versioning',
  },
  WEBHOOK_DELIVERIES_FAILING: {
    what: "Events created 3 to 10 days ago were never delivered, and Stripe's automatic retries (up to 3 days in live mode) are over. Only event types that one of the account's own endpoints or destinations subscribes to are counted. The audit reads one page of up to 100 events and keeps only a count per event type (tune with `ruleOptions.WEBHOOK_DELIVERIES_FAILING.threshold` in the config file; default 0).",
    why: 'Your systems never heard about those changes, and Stripe disables an endpoint whose deliveries keep failing for several days. This rule can fire days before that happens.',
    fix: 'Open the endpoint under Workbench → Webhooks to see the failed deliveries and the response your server gave. Make the handler return a 2xx status before doing slow work, then process the missed events by listing them with `delivery_success=false`. Delete the endpoint if nothing uses it.',
    docsUrl: 'https://docs.stripe.com/events/manage-webhook-endpoints#process-undelivered-events',
  },
  NO_CUSTOMER_PORTAL: {
    what: 'No portal configuration exists, or none is marked `is_default`, on an account with at least one active recurring price. (An account that only takes one-time payments is not flagged.)',
    why: 'Customers cannot self-serve plan changes, cancellations, invoices, or card updates — every change becomes a support ticket and expired-card churn goes unrecovered.',
    fix: 'Create a billing portal configuration and mark it the default in the Stripe Dashboard (Settings → Billing → Customer portal).',
    docsUrl: 'https://docs.stripe.com/customer-management',
  },
  PORTAL_PAYMENT_UPDATE_DISABLED: {
    what: 'The default portal disables payment-method updates.',
    why: 'Customers with an expiring or failing card cannot fix it themselves — a leading cause of involuntary churn.',
    fix: 'Enable "Customer can update their payment methods" on the default portal configuration.',
    docsUrl: 'https://docs.stripe.com/customer-management',
  },
  PORTAL_NO_CANCEL_FLOW: {
    what: 'The default portal disables subscription cancellation.',
    why: 'Forcing cancellations through support frustrates customers and risks chargebacks and disputes.',
    fix: 'Enable "Customer can cancel subscriptions" on the default portal configuration.',
    docsUrl: 'https://docs.stripe.com/customer-management',
  },
  PORTAL_NO_INVOICE_HISTORY: {
    what: 'The default portal hides invoice history.',
    why: 'Customers cannot self-serve receipts and billing records — a recurring support burden.',
    fix: 'Enable "Customer can view their invoice history" on the default portal configuration.',
    docsUrl: 'https://docs.stripe.com/customer-management',
  },
  PORTAL_NO_CUSTOMER_UPDATE: {
    what: 'The default portal disables customer-detail updates (email, address, tax id).',
    why: 'Customers cannot keep their billing information current.',
    fix: 'Enable "Customer can update their information" on the default portal configuration.',
    docsUrl: 'https://docs.stripe.com/customer-management',
  },
  PORTAL_LOGIN_PAGE_DISABLED: {
    what: 'The default portal has the hosted login page turned off.',
    why: 'There is no shareable self-serve URL — every portal visit must be deep-linked from your app.',
    fix: 'Enable the hosted login page on the default portal configuration if you want a standalone portal URL.',
    docsUrl: 'https://docs.stripe.com/customer-management',
  },
  PORTAL_PRORATION_NONE_ON_UPDATE: {
    what: 'The default portal allows subscription updates, lets customers change at least one thing (`default_allowed_updates` is not empty), and sets proration to `none`.',
    why: 'Mid-cycle upgrades are not charged the prorated difference, leaking revenue on every in-portal plan change.',
    fix: "Set the portal's subscription-update proration behavior to 'create_prorations' (or 'always_invoice') so upgrades are billed correctly.",
    docsUrl: 'https://docs.stripe.com/customer-management',
  },
  PORTAL_NO_RETURN_URL: {
    what: 'The default portal configuration has no `default_return_url`.',
    why: 'With it blank, the portal doesn\'t show the "Return to" link, so customers have no way back to your site, unless every portal session you create passes its own `return_url` (which the audit cannot see).',
    fix: 'Set a default redirect link on the default portal configuration (Settings → Billing → Customer portal), or pass return_url whenever you create a portal session.',
    docsUrl: 'https://docs.stripe.com/customer-management/integrate-customer-portal',
  },
  PRICE_NO_LOOKUP_KEY: {
    what: 'An active recurring price has no `lookup_key`.',
    why: 'Referencing prices by raw id is brittle — a `lookup_key` lets you swap the underlying price without a code change.',
    fix: 'Assign a stable lookup_key to the price so your integration references it by key, not id.',
    docsUrl: 'https://docs.stripe.com/products-prices/manage-prices',
  },
  ALL_PRICES_INACTIVE: {
    what: 'An active product has prices, but every one of them is inactive.',
    why: 'The product cannot be bought by price ID: Stripe does not let an inactive price be added to new invoices or subscriptions. Prices created inline with `price_data` are always inactive, so an integration that prices inline produces this on purpose.',
    fix: 'If customers should buy this product by price ID, activate a price for it. If it is no longer sold, archive the product. If you price it inline with `price_data`, suppress this rule.',
    docsUrl: 'https://docs.stripe.com/products-prices/manage-prices',
  },
  PRICE_ZERO_AMOUNT: {
    what: 'An active price has a unit amount of exactly `0` (distinct from a `null`/tiered amount).',
    why: 'If this is not an intentional free tier, the product is being given away.',
    fix: 'Confirm the zero amount is intentional; otherwise set a non-zero unit amount.',
    docsUrl: 'https://docs.stripe.com/products-prices/manage-prices',
  },
  DEFAULT_PRICE_MISSING_OR_INACTIVE: {
    what: "An active product's `default_price` points at an inactive price. A product with no default price is normal (API-created products have none) and is not flagged; the rule ID keeps its old name.",
    why: 'Stripe requires the default price to be active, and anything that reads `default_price` gets a price that cannot be added to new invoices or subscriptions.',
    fix: 'Set the product default price to one of its active prices, or archive the product if it is no longer sold.',
    docsUrl: 'https://docs.stripe.com/products-prices/manage-prices',
  },
  MULTIPLE_ACTIVE_PRICES_PER_PRODUCT: {
    what: 'More than one active price exists for the same product, currency, billing cadence and amount. Prices with different amounts are not duplicates, and neither are a fixed price and a pay-what-you-want price.',
    why: 'Stripe allows this, but identical active prices make it unclear which one new customers should get, and code that looks a price up by product can pick either.',
    fix: 'If the duplicates are not intentional, archive the extras and give the one you keep a lookup_key. Keep any you still need for existing subscribers active.',
    docsUrl: 'https://docs.stripe.com/products-prices/manage-prices',
  },
  PRICE_TAX_BEHAVIOR_UNSPECIFIED: {
    what: 'Tax is calculated on the account (Stripe Tax status `active`, or a third-party tax provider), an active price has `tax_behavior` unspecified, **and** the account has no default tax behavior. With a default set, Stripe applies it to the price and there is nothing to fix. One finding per price.',
    why: 'Stripe Tax needs one or the other to know whether the amount already includes tax.',
    fix: "Set a default tax behavior in your Stripe Tax settings; it covers every price that leaves its own unspecified. To treat one price differently, set its tax_behavior to 'inclusive' or 'exclusive' (this cannot be changed later).",
    docsUrl: 'https://docs.stripe.com/tax/products-prices-tax-codes-tax-behavior',
  },
  CUSTOM_UNIT_AMOUNT_NO_MINIMUM: {
    what: 'A customer-chosen (`custom_unit_amount`) price sets no minimum.',
    why: 'Customers can pay arbitrarily little — including effectively nothing.',
    fix: 'Set a minimum on the custom unit amount so pay-what-you-want has a floor.',
    docsUrl: 'https://docs.stripe.com/products-prices/manage-prices',
  },
  CROSS_CURRENCY_PRICES: {
    what: "A product has active prices in multiple base currencies and also uses `currency_options` for currencies other than a price's own.",
    why: 'Mixing per-currency Price objects with on-price `currency_options` makes "which price applies" ambiguous and easy to misconfigure.',
    fix: 'Pick one multi-currency mechanism per product — either separate Price objects per currency, or a single price with currency_options.',
    docsUrl: 'https://docs.stripe.com/products-prices/manage-prices',
  },
  DEFAULT_TAX_BEHAVIOR_UNSET: {
    what: 'Tax is calculated on the account (Stripe Tax status `active`, or a third-party tax provider), the tax settings have no default tax behavior, and at least one active price leaves its own `tax_behavior` unspecified.',
    why: 'Those prices cannot be taxed until one of the two is set.',
    fix: 'Set a default tax behavior in your Stripe Tax settings. Stripe recommends Automatic, which is exclusive for USD and CAD and inclusive for every other currency.',
    docsUrl: 'https://docs.stripe.com/tax/products-prices-tax-codes-tax-behavior',
  },
  TAX_SETTINGS_PENDING: {
    what: "Stripe Tax status is `pending`: required settings, such as your head office address, are missing. Not raised when a third-party tax app (Avalara, Anrok, Sphere) is the account's tax provider.",
    why: 'Stripe cannot calculate tax yet. If you owe tax on these sales and nothing else calculates it, the liability builds up unnoticed.',
    fix: 'Add your head office address (and a preset product tax code) in Settings → Tax to move the status to active. If you handle tax outside Stripe, suppress this rule.',
    docsUrl: 'https://docs.stripe.com/tax/set-up',
  },
  TAX_NO_ACTIVE_REGISTRATIONS: {
    what: 'Stripe Tax status is `active` (provider `stripe`), but `GET /v1/tax/registrations?status=active` returns nothing. Read with the same `tax_settings_read` permission; skipped if the list cannot be read.',
    why: "Stripe only collects tax where you are registered. Without a registration in the customer's location, the calculation returns zero tax, so every taxed sale charges 0 tax.",
    fix: "Add a registration for each place you are registered to collect tax (Tax → Locations in the Dashboard, or the Registrations API). A scheduled registration starts collecting on its start date. If you're not registered anywhere yet, use Stripe's threshold monitoring to see where you need to.",
    docsUrl: 'https://docs.stripe.com/tax/registering',
  },
  TAX_HEAD_OFFICE_INCOMPLETE: {
    what: 'The Stripe Tax head office is in the US with only a country, or a country and state, and no postal code. Not raised for a third-party tax provider.',
    why: "Stripe supports a full address or a country and postal code. With only a country and state it can't calculate tax for US customers, even when the settings report status `active`.",
    fix: 'Add at least the postal code to the head office address (Settings → Tax, or head_office[address][postal_code] on the Tax Settings API). A full street address gives the most precise result.',
    docsUrl: 'https://docs.stripe.com/tax/settings-api',
  },
  UNBRANDED_RECEIPTS: {
    what: 'The account has neither a branding icon nor a logo.',
    why: 'Receipts, invoices, and the customer portal render unbranded — eroding trust and increasing dispute risk.',
    fix: 'Upload a branding icon and/or logo in the Stripe Dashboard (Settings → Branding).',
    docsUrl: 'https://docs.stripe.com/api/accounts',
  },
  DEFAULT_ACCOUNT_TAX_IDS_MISSING: {
    what: 'No default account tax ids are set.',
    why: 'Your business tax registration number does not appear on invoices — a compliance gap in many jurisdictions.',
    fix: 'Set default account tax IDs in your invoice settings so they appear on every invoice.',
    docsUrl: 'https://docs.stripe.com/api/accounts',
  },
  STATEMENT_DESCRIPTOR_MISSING: {
    what: 'No statement descriptor is set on the account.',
    why: 'Charges may appear on customer card statements without a recognizable name — a leading cause of "I don\'t recognize this charge" disputes and chargebacks.',
    fix: 'Set a clear statement descriptor in the Stripe Dashboard (Settings → Public details / Payments).',
    docsUrl: 'https://docs.stripe.com/api/accounts',
  },
  TEST_KEY_DETECTED_LIVE: {
    what: 'The audit key has a test prefix but account responses report `livemode=true`.',
    why: 'The key/environment is misconfigured — test tooling may be operating on real production data.',
    fix: 'Confirm which environment you intend to audit and use a key whose prefix matches it.',
    docsUrl: 'https://docs.stripe.com/keys',
  },
  LIVE_KEY_DETECTED_TEST: {
    what: 'The audit key has a live prefix but account responses report `livemode=false`.',
    why: 'The key/environment is mismatched — results will not reflect your production configuration.',
    fix: 'Use a key whose prefix matches the environment you intend to audit.',
    docsUrl: 'https://docs.stripe.com/keys',
  },
  RESTRICTED_KEY_PERMISSION_PROBE: {
    what: 'The audit key could not read one or more of the six default read regions, so those rules were skipped.',
    why: 'The audit is partial. (This is expected if you intentionally scoped the key narrower than the six read regions.)',
    fix: 'Grant the key read access to the regions it could not read for a complete audit, or accept the reduced coverage.',
    docsUrl: 'https://docs.stripe.com/keys/restricted-api-keys',
  },
  ACCOUNT_CHARGES_DISABLED: {
    what: 'The account reports it cannot currently create charges.',
    why: 'Every payment attempt will fail until this is resolved — usually an onboarding or verification gap.',
    fix: 'Complete account onboarding / verification in the Stripe Dashboard so charges are enabled.',
    docsUrl: 'https://docs.stripe.com/api/accounts',
  },
  ACCOUNT_REQUIREMENTS_DUE: {
    what: 'Stripe reports outstanding account requirements (currently due, or a disabled reason).',
    why: 'Unmet requirements can disable charges or payouts, interrupting revenue.',
    fix: 'Submit the outstanding requirements in the Stripe Dashboard before they disable the account.',
    docsUrl: 'https://docs.stripe.com/api/accounts',
  },
  BILLING_MODE_NOT_MIGRATED: {
    what: "One or more subscriptions still run `billing_mode` `'classic'`.",
    why: 'Stripe keeps classic for backward compatibility and recommends flexible, which has more accurate proration and newer features (some, such as pausing a subscription, need it). Migration is not required.',
    fix: 'Migrate subscriptions with POST /v1/subscriptions/:id/migrate (billing_mode.type=flexible), or from the Dashboard. A regular subscription update cannot change billing_mode, and a migration cannot be reversed, so test proration on one subscription first. Subscriptions with an active schedule can only be migrated through the API.',
    docsUrl: 'https://docs.stripe.com/billing/subscriptions/billing-mode',
  },
  TRIAL_WITHOUT_PAYMENT_COLLECTION: {
    what: "One or more trialing subscriptions have no payment method on the subscription and `trial_settings.end_behavior.missing_payment_method` set to `cancel` or `pause`. The customer's own default payment method is not visible to the audit, so some of these may still be covered.",
    why: 'When such a trial ends with no payment method attached, Stripe cancels or pauses the subscription instead of raising an invoice. The conversion is lost silently — there is no failed payment, no dunning, and nothing for revenue recovery to retry.',
    fix: "Set trial_settings.end_behavior.missing_payment_method to 'create_invoice' so the trial ends with a collectible invoice and enters dunning, or require a payment method up front (Checkout or a SetupIntent at trial signup) so the trial can convert automatically.",
    docsUrl: 'https://docs.stripe.com/api/subscriptions',
  },
  SUBSCRIPTIONS_PAST_DUE_ACCUMULATING: {
    what: 'Subscriptions are sitting in `past_due` (an invoice payment failed) or `unpaid` (the retry schedule ran out).',
    why: 'An unpaid balance is revenue you already earned and have not collected. This is a state, not proof of a misconfiguration — some `past_due` is normal while dunning runs — so the finding is advisory and asks you to verify the settings behind it rather than asserting a fault. The retry policy itself is Dashboard-only and not readable by this audit (see `SMART_RETRIES_DISABLED` under Dropped rules).',
    fix: 'Check Billing > Revenue recovery > Retries in the Dashboard: confirm Smart Retries (or a custom schedule) is enabled, that failed-payment emails are on, and that the end-of-retry behavior (cancel / mark unpaid / leave past_due) matches your intent. Enable the customer portal payment-method update so customers can self-serve a fix.',
    docsUrl: 'https://docs.stripe.com/billing/revenue-recovery',
  },
  SUBSCRIPTION_COLLECTION_PAUSED: {
    what: 'Subscriptions carry `pause_collection`, so Stripe is not collecting payment on them. The finding says how many have no `resumes_at` date.',
    why: 'No status filter shows this. Stripe leaves the status unchanged and the customer keeps access. With no `resumes_at`, collection stays off until someone unsets it by hand. (The separate `paused` status, which also stops invoices, is `SUBSCRIPTIONS_PAUSED`.)',
    fix: 'Review each paused subscription: confirm the pause is still intentional and that it has a resumes_at date rather than running open-ended. Resume collection by updating the subscription with pause_collection unset.',
    docsUrl: 'https://docs.stripe.com/billing/subscriptions/pause-payment',
  },
  SUBSCRIPTIONS_PAUSED: {
    what: 'Subscriptions have status `paused`. The finding breaks them down by the reason Stripe records: retries ran out, the first renewal payment failed, a trial ended with no payment method, or someone paused it.',
    why: 'Stripe generates no invoices for a paused subscription, so there is no failed payment and nothing to retry. Accounts can now pause automatically after a payment failure, so lost revenue can sit here instead of in `past_due`. Advisory: some pauses are intentional.',
    fix: 'Review the paused subscriptions in the Dashboard. For those paused by a failed payment or a trial with no card, ask the customer for a payment method and resume. Handle customer.subscription.paused so your app removes access while nothing is billed.',
    docsUrl: 'https://docs.stripe.com/billing/subscriptions/pause',
  },
  SUBSCRIPTION_INVOICE_FINALIZATION_FAILED: {
    what: 'Subscriptions whose latest invoice failed to finalize (`collection_details.requires_attention`).',
    why: 'The invoice stays a draft that cannot be paid, but the subscription stays `active`. The customer can keep using a service you are not charging for.',
    fix: 'In the Dashboard, filter Subscriptions by "Requires attention" and open each failed invoice to see its error. Fix the cause, then finalize the invoice. Subscribe to invoice.finalization_failed so the next one alerts you.',
    docsUrl:
      'https://docs.stripe.com/billing/subscriptions/manage-subscriptions-requiring-attention',
  },
  PAUSE_ON_FAILURE_WILL_CANCEL: {
    what: "*Inferred.* Some subscriptions are paused with reason `first_payment_failure` or `final_payment_failure`, so the account pauses on payment failure (the setting itself is Dashboard-only). Some active, past-due or trialing subscriptions can't be paused: classic billing mode, `send_invoice`, an attached schedule, or a billing schedule. Counts only.",
    why: "When Stripe can't pause after the first failure, the subscription stays `past_due`. When it can't pause after the final failure, Stripe cancels the subscription instead.",
    fix: 'Make the subscriptions pausable: migrate classic ones to flexible billing mode, switch send_invoice ones to charge_automatically, and use a pause schedule (or release the schedule) where one is attached. Or, if canceling them is intended, no change is needed. Check the setting under Billing → Revenue recovery.',
    docsUrl:
      'https://docs.stripe.com/billing/revenue-recovery/smart-retries/pause-on-payment-failure',
  },
  METER_ERROR_NOT_MONITORED: {
    what: "Active billing meters exist but no enabled event destination that receives this account's own events (`events_from` includes `@self` or is unset) listens for `v1.billing.meter.error_report_triggered` (or `*`).",
    why: 'Meter events that fail validation are silently dropped — unrecorded usage is unbilled revenue, and nothing alerts you.',
    fix: "Create (or enable) an event destination subscribed to 'v1.billing.meter.error_report_triggered', with events_from including @self, and wire it to your alerting, so failed meter events surface instead of silently costing revenue.",
    docsUrl: 'https://docs.stripe.com/events/how-events-work',
  },
  HIGH_PERCENT_COUPON: {
    what: 'A still-redeemable coupon takes ≥90% off (threshold tunable via `ruleOptions`).',
    why: 'A leaked or forgotten giveaway-grade coupon silently erases revenue on every invoice it touches.',
    fix: 'Delete the coupon (existing discounts stay) or deactivate its promotion codes. A coupon cannot be edited to add redeem_by or max_redemptions after it is created; only its name, metadata and currency_options can change. Keep steep discounts on short-lived, single-use promotion codes instead.',
    docsUrl: 'https://docs.stripe.com/api/coupons',
  },
  HIGH_AMOUNT_COUPON: {
    what: "A still-redeemable coupon takes a large fixed amount off, in its own currency or any of its `currency_options` (default ≥ 50 000 in the currency's smallest unit: 500.00 USD, or ¥50,000 since JPY has no decimals; threshold tunable via `ruleOptions`).",
    why: 'A leaked or forgotten large fixed discount silently erases revenue on every invoice it touches. The threshold is absolute and not converted between currencies — Stripe has no coupon→price linkage to size it against, so tune it to your pricing.',
    fix: 'Delete the coupon (existing discounts stay) or deactivate its promotion codes. A coupon cannot be edited to add redeem_by or max_redemptions after it is created; only its name, metadata and currency_options can change. Keep steep discounts on short-lived, single-use promotion codes instead.',
    docsUrl: 'https://docs.stripe.com/api/coupons',
  },
  FOREVER_COUPON_STILL_VALID: {
    what: "A coupon with `duration 'forever'` is still redeemable.",
    why: 'Once applied it discounts every invoice for that customer indefinitely — each new redemption is a permanent revenue reduction. The finding also states the coupon\'s blast radius from `applies_to.products`: either "applies to ALL products in the catalog" (unscoped, the default) or "scoped to N products". The linkage is product-level only — Stripe has no coupon→price linkage, which is why `COUPON_FOREVER_ON_ALL_PRICES` is a permanent non-goal.',
    fix: "If the forever discount is not intentional: Delete the coupon (existing discounts stay) or deactivate its promotion codes. A coupon cannot be edited to add redeem_by or max_redemptions after it is created; only its name, metadata and currency_options can change. For future promotions, create coupons with duration 'once' or 'repeating'.",
    docsUrl: 'https://docs.stripe.com/api/coupons',
  },
  COUPON_RESTRICTED_TO_INACTIVE_PRODUCTS: {
    what: "A still-valid coupon whose `applies_to.products` are all inactive. A product the audit cannot see (no price in the price list) counts as unknown, never inactive. Also reads `prices` for each product's status.",
    why: 'The coupon discounts nothing a customer can buy, so a promotion built on it gives no discount.',
    fix: 'Point the promotion at a coupon scoped to products you still sell (applies_to cannot be edited after a coupon is created), or reactivate the product. If the coupon is retired, delete it.',
    docsUrl: 'https://docs.stripe.com/api/coupons',
  },
}
