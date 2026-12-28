# stripe-audit — restricted-key scopes reference

For the skeptical (rightly so — you're handing a tool a key to your billing
account): this page enumerates **every permission stripe-audit ever asks for,
which rules need it, and what is never requested**. The CLI is read-only by
construction — it contains no Stripe write calls (enforced by a guard test) —
and the key model is least-privilege: one purpose, read-only, nothing broad.

Source of truth in code: `RESTRICTED_KEY_READ_SCOPES` + `DEEP_SCOPE_PARAMS` in
[`src/deep-link.ts`](../src/deep-link.ts), and each rule's `requires` in
[`src/rules/`](../src/rules/). This page mirrors those constants; the
`--list-rules` output and `docs/rules.md` are kept in lockstep with the registry.

## Base scopes (every audit) — grant Read, everything else None

Create the key at https://dashboard.stripe.com/apikeys (there is deliberately
no query-string prefill — Stripe documents no such contract, so the CLI links
the stable page and tells you exactly what to click). Choose **Create secret key**,
then custom permissions: Stripe now creates restricted `rk_` keys from that button.

| Dashboard permission (Read) | Snapshot region | Consumed by |
|---|---|---|
| Account (no id is documented for `GET /v1/account`) | `account` | TEST/LIVE key-mode rules, ACCOUNT_CHARGES_DISABLED, ACCOUNT_REQUIREMENTS_DUE, RESTRICTED_KEY_PERMISSION_PROBE, branding/statement/tax-id configuration rules |
| Webhook Endpoints (`webhook_read`) | `webhook_endpoints` | all `WEBHOOK_*` rules |
| Products (`product_read`) | `prices` (products expand inline) | pricing rules reading `product` |
| Prices (`plan_read`) | `prices` | all price rules (PRICE_*, ALL_PRICES_INACTIVE, CROSS_CURRENCY_PRICES, …) |
| Customer Portal (`customer_portal_read`) | `billing_portal` | all `PORTAL_*` rules + NO_CUSTOMER_PORTAL |
| Tax (`tax_settings_read`) | `tax` (settings + `GET /v1/tax/registrations?status=active`, same permission; only a yes/no is kept) | TAX_SETTINGS_PENDING, TAX_NO_ACTIVE_REGISTRATIONS, TAX_HEAD_OFFICE_INCOMPLETE, DEFAULT_TAX_BEHAVIOR_UNSET, PRICE_TAX_BEHAVIOR_UNSPECIFIED |
| *none extra:* covered by Webhook Endpoints (`webhook_read`) | `event_destinations` (v2; a 404 marks the region unavailable and skips its rules) | WEBHOOK_SELECTION_REQUIRED_MISSED (base); METER_ERROR_NOT_MONITORED (still a `--deep` rule, because it also needs meters) |

## Deep scopes (`--deep` only) — added on top of the base 6

The ids in parentheses come from Stripe's
[API permissions reference](https://docs.stripe.com/keys/permissions-reference). Paste
one into the key builder's search box to find the matching permission.

| Dashboard permission (Read) | Snapshot region | Consumed by |
|---|---|---|
| Subscriptions (`subscription_read`) | `subscriptions` (aggregate counts only — no per-customer data retained) | BILLING_MODE_NOT_MIGRATED, TRIAL_WITHOUT_PAYMENT_COLLECTION, SUBSCRIPTIONS_PAST_DUE_ACCUMULATING, SUBSCRIPTION_COLLECTION_PAUSED, SUBSCRIPTIONS_PAUSED, SUBSCRIPTION_INVOICE_FINALIZATION_FAILED, PAUSE_ON_FAILURE_WILL_CANCEL |
| Billing Meters (`billing_meter_read`) | `meters` | METER_ERROR_NOT_MONITORED |
| Coupons (`coupon_read`) | `coupons` | HIGH_PERCENT_COUPON, HIGH_AMOUNT_COUPON, FOREVER_COUPON_STILL_VALID, COUPON_RESTRICTED_TO_INACTIVE_PRODUCTS (also reads `prices` for product status) |
| Events (`event_read`) | `events` (one page of undelivered events; only a count per event type is kept) | WEBHOOK_DELIVERIES_FAILING |

**Events is the broadest permission on this page, so decide whether you want it.** An
event holds a copy of the object it is about, so a key with `event_read` can read
customer details, invoices and payments from the last 30 days. Stripe has no narrower
permission for delivery status. stripe-audit requests only undelivered events, reads
each one's `type`, and discards the rest: no payload reaches the report. If you would
rather not grant it, leave it out. Every other deep rule still runs, and
WEBHOOK_DELIVERIES_FAILING is listed as skipped.

A key that cannot read a base region does not error either: the rules that need it are
skipped (`scope-not-granted`) and `RESTRICTED_KEY_PERMISSION_PROBE` names the region.

A `--deep` run with a base-6 key does not error: each ungranted deep region
degrades to null, the affected rules land in the report's **skipped** section
(`deep-scope-not-granted`), and the CLI prints exactly which permissions to add.

## Never requested — in any mode

- **Radar** — the radar rule was consciously dropped: its toggle is
  Dashboard-only, unreadable via any restricted key
  ([Stripe support](https://support.stripe.com/questions/radar-for-setup-intents)). stripe-audit never asks for a
  Radar permission it cannot use (least privilege).
- **Customers, Charges, PaymentIntents, Balance, Payouts** — no rule reads them.
  (The optional Events permission above can expose copies of some of these objects.)
- **Any write permission whatsoever** — the tool issues only list/retrieve
  calls; a guard test fails the build if a write method appears in the fetcher.

## Related

- Rule catalog with per-rule scope and permission: `npx stripe-audit --list-rules`
  (includes the rules not built), `npx stripe-audit --explain RULE_ID`, and
  [`docs/rules.md`](rules.md).
