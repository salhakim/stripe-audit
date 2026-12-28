/**
 * stripe-audit — read-only account fetcher.
 *
 * Issues ONLY read calls against a minimal read-only key and assembles a
 * {@link StripeAccountSnapshot}. It contains NO Stripe write methods (asserted by
 * a guard test). Per-region scope-probing means a partial-scope key
 * reports which regions it could read (via `scopeProbe`) instead of crashing on
 * the first `StripePermissionError`; any non-permission error propagates after
 * the SDK's own network retries.
 *
 * Two-speed: `options.deep` flips `auditScope` to 'deep' and fans out over the
 * gate-approved deep regions under the same allSettled + scope-probe
 * discipline as the base reads. `{deep: false}` constructs ZERO deep requests,
 * so a base key never triggers a speculative 403. Event destinations are a base
 * read since v0.4 (`webhook_read` covers them); the `event_destinations` scope id
 * stays in the engine's deep set only so a rule that REQUIRES it remains deep.
 */
import Stripe from 'stripe'
import { stripeAccountSnapshotSchema } from './snapshot-schema'
import { detectKeyMode } from './key'
import { MAX_LIST_ITEMS } from './config/defaults'
import type {
  StripeAccountSnapshot,
  SnapshotAccount,
  SnapshotWebhookEndpoint,
  SnapshotPrice,
  SnapshotProduct,
  SnapshotPortalConfiguration,
  SnapshotTaxSettings,
  SubscriptionSummary,
  SnapshotMeter,
  ThinEventDestination,
  UndeliveredEventSummary,
  SnapshotCoupon,
  ScopeGrant,
  RuleScope,
} from './types'

// The list cap (`MAX_LIST_ITEMS`, default = SDK_AUTOPAGE_MAX - 1) and the SDK
// autopage ceiling now live in ./config/defaults — the single source shared with
// the zod schema, so the config `.max()` bound and the fetcher's `cap + 1`
// legality can never drift. A per-run override arrives via FetchOptions.maxListItems.

/**
 * Split a fetched list at `cap`, reporting whether it overflowed.
 *
 * Lists are fetched with a limit of `cap + 1` precisely so this can tell a
 * catalog of *exactly* `cap` (complete) apart from one *larger* than `cap`
 * (truncated) — `length > cap` is only possible when at least one item beyond the
 * cap existed. When truncated, only the first `cap` items are kept; the overflow
 * is reported (not silently dropped) so the snapshot can flag a PARTIAL audit.
 */
export function applyBound<T>(items: T[], cap: number): { items: T[]; truncated: boolean } {
  if (items.length > cap) {
    return { items: items.slice(0, cap), truncated: true }
  }
  return { items, truncated: false }
}

/** Options for {@link fetchAccountSnapshot}. `deep` is the v0.2 two-speed opt-in. */
export interface FetchOptions {
  deep?: boolean
  /**
   * Per-list item cap (config-file knob). `undefined` → {@link MAX_LIST_ITEMS}
   * (the byte-unchanged default). The config schema bounds it to
   * `1..LIST_ITEMS_CEILING`, so `cap + 1` is always a legal SDK autopage limit.
   */
  maxListItems?: number
}

/**
 * Permission-denied predicate covering BOTH API generations.
 *
 * v1 REST 403s arrive as `StripePermissionError`. v2 endpoints (e.g. the
 * event-destinations list) route through the SDK's `generateV2Error`, which
 * falls back to the v1 mapping for 403s (`node_modules/stripe/cjs/Error.js`) —
 * but the raw-shape guard below also catches a v2 permission miss expressed as
 * a plain `StripeError` with `statusCode` 403, so a divergent v2 error shape
 * degrades the region instead of crashing the deep fan-out. Both branches are
 * pinned by `test/fetcher-deep.test.ts`.
 */
export function isPermissionDenied(err: unknown): boolean {
  if (err instanceof Stripe.errors.StripePermissionError) return true
  return err instanceof Stripe.errors.StripeError && err.statusCode === 403
}

/**
 * Not-found predicate: Stripe answered 404 for the endpoint itself. Used ONLY for
 * the v2 event-destinations list, which some environments do not serve: stripe-mock
 * answers `GET /v2/core/event_destinations` with 404 "Unrecognized request URL".
 * The SDK maps a v2 404 to `StripeInvalidRequestError` with `statusCode` 404
 * (`node_modules/stripe/cjs/Error.js`, generateV2Error).
 */
export function isEndpointNotFound(err: unknown): boolean {
  return err instanceof Stripe.errors.StripeError && err.statusCode === 404
}

/**
 * Like {@link probeListRegion}, for a region Stripe may not serve at all. A 404
 * from the list endpoint is recorded as `{scope, granted:false, unavailable:true}`
 * and degrades to `[]`, so the audit continues and rules that require the region
 * are skipped rather than passed. A permission error keeps the normal denied path;
 * anything else still propagates.
 */
async function probeOptionalListRegion<T>(
  scope: RuleScope,
  fetchList: () => Promise<T[]>,
  grants: ScopeGrant[],
  truncated: RuleScope[],
  cap: number,
): Promise<T[]> {
  try {
    return await probeListRegion(scope, fetchList, grants, truncated, cap)
  } catch (err) {
    if (isEndpointNotFound(err)) {
      grants.push({ scope, granted: false, unavailable: true })
      return []
    }
    throw err
  }
}

/**
 * Run one region's fetch, recording the grant in `grants`. A permission-denied
 * error (the key lacks that scope — {@link isPermissionDenied}, v1 or v2 shape)
 * is caught and recorded as `{scope, granted:false}`, returning `fallback` so
 * the audit continues with a partial snapshot. Any other error propagates
 * (after the SDK's own network retries).
 */
async function probeRegion<T>(
  scope: RuleScope,
  fetch: () => Promise<T>,
  fallback: T,
  grants: ScopeGrant[],
): Promise<T> {
  try {
    const result = await fetch()
    grants.push({ scope, granted: true })
    return result
  } catch (err) {
    if (isPermissionDenied(err)) {
      grants.push({ scope, granted: false })
      return fallback
    }
    throw err
  }
}

/**
 * Scope-probe a LIST region and bound it to `cap` (the effective per-run cap —
 * {@link FetchOptions.maxListItems} or {@link MAX_LIST_ITEMS}).
 *
 * `fetchList` must request `cap + 1` items so {@link applyBound} can detect
 * overflow. A permission-denied region degrades to `[]` (never flagged as
 * truncated — there was nothing to truncate); a region that overflowed the cap
 * records its scope in `truncated`. Returns the bounded (≤ `cap`) list.
 */
async function probeListRegion<T>(
  scope: RuleScope,
  fetchList: () => Promise<T[]>,
  grants: ScopeGrant[],
  truncated: RuleScope[],
  cap: number,
): Promise<T[]> {
  const all = await probeRegion<T[]>(scope, fetchList, [], grants)
  const bounded = applyBound(all, cap)
  if (bounded.truncated) {
    truncated.push(scope)
  }
  return bounded.items
}

function mapAccount(account: Stripe.Account | null): SnapshotAccount {
  if (!account) {
    return {
      id: '',
      defaultAccountTaxIds: [],
      statementDescriptor: null,
      branding: { icon: null, logo: null },
      defaultAccountTaxIdsSet: false,
      chargesEnabled: false,
      requirements: null,
    }
  }
  const settings = account.settings
  const icon = settings?.branding?.icon
  const logo = settings?.branding?.logo
  // default_account_tax_ids is (string | TaxId)[] (expandable); we don't expand,
  // so normalize each entry to its id string.
  const taxIds = (settings?.invoices?.default_account_tax_ids ?? []).map((t) =>
    typeof t === 'string' ? t : t.id,
  )
  return {
    id: account.id,
    defaultAccountTaxIds: taxIds,
    statementDescriptor: settings?.payments?.statement_descriptor ?? null,
    branding: {
      icon: typeof icon === 'string' ? icon : null,
      logo: typeof logo === 'string' ? logo : null,
    },
    defaultAccountTaxIdsSet: taxIds.length > 0,
    chargesEnabled: account.charges_enabled ?? false,
    requirements: account.requirements
      ? {
          currentlyDue: account.requirements.currently_due ?? [],
          disabledReason: account.requirements.disabled_reason ?? null,
        }
      : null,
  }
}

function mapWebhook(endpoint: Stripe.WebhookEndpoint): SnapshotWebhookEndpoint {
  return {
    id: endpoint.id,
    url: endpoint.url,
    status: endpoint.status === 'enabled' ? 'enabled' : 'disabled',
    enabledEvents: endpoint.enabled_events,
    apiVersion: endpoint.api_version ?? null,
    description: endpoint.description ?? null,
  }
}

/** Normalize a `product.default_price` reference (id string, expanded Price, or null) to its id. */
function defaultPriceId(
  defaultPrice: string | Stripe.Price | Stripe.DeletedPrice | null | undefined,
): string | null {
  if (defaultPrice == null) return null
  return typeof defaultPrice === 'string' ? defaultPrice : defaultPrice.id
}

function mapProduct(product: string | Stripe.Product | Stripe.DeletedProduct): SnapshotProduct {
  if (typeof product === 'string') {
    return { id: product, name: '', active: false, defaultPrice: null }
  }
  if ('deleted' in product) {
    return { id: product.id, name: '(deleted product)', active: false, defaultPrice: null }
  }
  return {
    id: product.id,
    name: product.name,
    active: product.active,
    defaultPrice: defaultPriceId(product.default_price),
  }
}

function mapPrice(price: Stripe.Price): SnapshotPrice {
  return {
    id: price.id,
    active: price.active,
    taxBehavior: price.tax_behavior ?? null,
    currency: price.currency,
    unitAmount: price.unit_amount ?? null,
    // The SDK types enums as open (a future value must not break callers). Only
    // 'recurring' carries a cadence, so anything else is treated as one-time.
    type: price.type === 'recurring' ? 'recurring' : 'one_time',
    recurring: price.recurring
      ? { interval: price.recurring.interval, intervalCount: price.recurring.interval_count }
      : null,
    nickname: price.nickname ?? null,
    lookupKey: price.lookup_key ?? null,
    customUnitAmount: price.custom_unit_amount
      ? { minimum: price.custom_unit_amount.minimum ?? null }
      : null,
    // currency_options is only present when expanded (see the list call below).
    // The price's own currency is dropped: it is the default, not an extra
    // currency, so a single-currency price never reads as multi-currency here.
    // (Whether Stripe echoes the default currency in the expanded map is not
    // stated in the cached docs or SDK types; dropping it is correct either way.)
    currencyOptions: price.currency_options
      ? Object.keys(price.currency_options).filter((c) => c !== price.currency)
      : [],
    product: mapProduct(price.product),
  }
}

function mapPortal(config: Stripe.BillingPortal.Configuration): SnapshotPortalConfiguration {
  const features = config.features
  return {
    id: config.id,
    isDefault: config.is_default,
    customerUpdate: features.customer_update.enabled,
    invoiceHistory: features.invoice_history.enabled,
    paymentMethodUpdate: features.payment_method_update.enabled,
    subscriptionCancel: features.subscription_cancel.enabled,
    subscriptionUpdate: features.subscription_update.enabled,
    // login_page is a top-level field on the Configuration object, NOT under
    // features (portal_configuration.md:291; SDK Configuration.LoginPage).
    loginPage: config.login_page.enabled,
    subscriptionUpdateProration: features.subscription_update.proration_behavior ?? null,
    subscriptionUpdateAllowedUpdates: features.subscription_update.default_allowed_updates ?? [],
    defaultReturnUrl: config.default_return_url ?? null,
  }
}

/** The tax region: the settings object plus whether any registration is active. */
interface TaxRead {
  settings: Stripe.Tax.Settings
  hasActiveRegistration: boolean | null
}

/**
 * Whether the account has at least one active tax registration. `GET
 * /v1/tax/registrations` needs the same `tax_settings_read` permission as the
 * settings (api-key-permissions.md), so it rides inside the tax region. `limit: 1`
 * is enough for a yes/no, and no registration is kept. A refused or unserved list
 * gives null (unknown) so the rule that needs it is skipped; any other error
 * propagates like every other read.
 */
async function readHasActiveRegistration(stripe: Stripe): Promise<boolean | null> {
  try {
    const page = await stripe.tax.registrations.list({ status: 'active', limit: 1 })
    return page.data.length > 0
  } catch (err) {
    if (isPermissionDenied(err) || isEndpointNotFound(err)) return null
    throw err
  }
}

function mapTax(read: TaxRead | null): SnapshotTaxSettings | null {
  // null = scope denied. Stripe returns the settings object for every account; one
  // that never set tax up reads status 'pending' (https://docs.stripe.com/tax/settings-api).
  if (!read) return null
  const { settings } = read
  const address = settings.head_office?.address
  return {
    status: settings.status === 'active' ? 'active' : 'pending',
    defaultTaxBehavior: settings.defaults?.tax_behavior ?? null,
    provider: settings.defaults?.provider ?? 'stripe',
    headOffice: address
      ? {
          country: address.country ?? null,
          state: address.state ?? null,
          postalCode: address.postal_code ?? null,
        }
      : null,
    hasActiveRegistration: read.hasActiveRegistration,
  }
}

/**
 * Why pause-on-payment-failure could not pause this subscription
 * (subscription-pause-payment.md, "Subscriptions you can't pause"). Only statuses
 * that can still reach a renewal failure are considered. An active trial is left out:
 * it ends before a renewal invoice can fail.
 */
function unpausableReasons(sub: Stripe.Subscription): string[] {
  if (sub.status !== 'active' && sub.status !== 'past_due' && sub.status !== 'trialing') return []
  const reasons: string[] = []
  if (sub.billing_mode?.type === 'classic') reasons.push('classic')
  if (sub.collection_method === 'send_invoice') reasons.push('send_invoice')
  if (sub.schedule != null) reasons.push('schedule')
  if ((sub.billing_schedules?.length ?? 0) > 0) reasons.push('billing_schedule')
  return reasons
}

// ── deep-region mappers (regions per the readability verify-gate verdicts) ──

/** Aggregate counts only (bounded output for large fleets). */
function mapSubscriptionSummary(subs: Stripe.Subscription[]): SubscriptionSummary {
  const byStatus: Record<string, number> = {}
  const byBillingMode: Record<string, number> = {}
  const byTrialEndBehavior: Record<string, number> = {}
  const byPauseReason: Record<string, number> = {}
  let pausedCollectionCount = 0
  let pausedIndefinitelyCount = 0
  let finalizationFailedCount = 0
  let unpausableCount = 0
  const byUnpausableReason: Record<string, number> = {}
  for (const sub of subs) {
    byStatus[sub.status] = (byStatus[sub.status] ?? 0) + 1
    // billing_mode.type: 'classic' | 'flexible' (the BILLING_MODE readability verify-gate).
    const mode = sub.billing_mode?.type ?? 'unknown'
    byBillingMode[mode] = (byBillingMode[mode] ?? 0) + 1
    // Only TRIALING subscriptions can have a trial end without a payment method,
    // so the aggregate is scoped to them (the TRIAL_END_BEHAVIOR readability verify-gate).
    // `trial_settings` is nullable on the Subscription object; an unset one is
    // bucketed as 'create_invoice' — the non-at-risk behavior — so a missing
    // setting never manufactures a finding. `end_behavior` is optional-chained
    // for the same reason `billing_mode` above is: the SDK types both as
    // required, but a partial/older-version response must degrade one aggregate,
    // never throw out of the mapper and abort the whole audit.
    // A trial that already carries a subscription-level payment method converts
    // normally, so only trials with none are counted. The customer-level default
    // is not visible here (it needs a read of every customer).
    if (
      sub.status === 'trialing' &&
      sub.default_payment_method == null &&
      sub.default_source == null
    ) {
      const endBehavior =
        sub.trial_settings?.end_behavior?.missing_payment_method ?? 'create_invoice'
      byTrialEndBehavior[endBehavior] = (byTrialEndBehavior[endBehavior] ?? 0) + 1
    }
    // pause_collection is nullable and NOT reflected in `status` — the SDK's own
    // note says the status "will be unchanged and will not be updated to
    // `paused`" — so this count is the only way the audit can see a paused
    // subscription (the PAUSE_COLLECTION readability verify-gate).
    if (sub.pause_collection) {
      pausedCollectionCount += 1
      if (sub.pause_collection.resumes_at == null) pausedIndefinitelyCount += 1
    }
    // status 'paused' is a different state from pause_collection: no invoices are
    // generated at all (the SUBSCRIPTION_PAUSED readability verify-gate).
    if (sub.status === 'paused') {
      const reason = sub.status_details?.paused?.subscription?.type ?? 'unknown'
      byPauseReason[reason] = (byPauseReason[reason] ?? 0) + 1
    }
    // Set by Stripe when an invoice fails to finalize; status stays unchanged
    // (the INVOICE_FINALIZATION readability verify-gate).
    if (sub.collection_details?.requires_attention) finalizationFailedCount += 1
    const reasons = unpausableReasons(sub)
    if (reasons.length > 0) unpausableCount += 1
    for (const reason of reasons) byUnpausableReason[reason] = (byUnpausableReason[reason] ?? 0) + 1
  }
  return {
    total: subs.length,
    byStatus,
    byBillingMode,
    byTrialEndBehavior,
    pausedCollectionCount,
    pausedIndefinitelyCount,
    byPauseReason,
    finalizationFailedCount,
    unpausableCount,
    byUnpausableReason,
  }
}

function mapMeter(meter: Stripe.Billing.Meter): SnapshotMeter {
  return {
    id: meter.id,
    displayName: meter.display_name,
    status: meter.status,
    eventName: meter.event_name,
  }
}

function mapThinDestination(dest: Stripe.V2.Core.EventDestination): ThinEventDestination {
  return {
    id: dest.id,
    name: dest.name,
    status: dest.status,
    enabledEvents: dest.enabled_events,
    eventsFrom: dest.events_from ?? null,
  }
}

function mapCoupon(coupon: Stripe.Coupon): SnapshotCoupon {
  return {
    id: coupon.id,
    name: coupon.name ?? null,
    percentOff: coupon.percent_off ?? null,
    amountOff: coupon.amount_off ?? null,
    currency: coupon.currency ?? null,
    duration: coupon.duration,
    valid: coupon.valid,
    // `applies_to` and `currency_options` are includable fields: the API returns
    // them only when expanded (api/coupons_object.md marks both "expandable"; the
    // SDK types them as undocumented optionals, the same shape as Price
    // `currency_options`). The coupon list call below expands both. Absent and
    // null both mean "unscoped".
    appliesToProducts: coupon.applies_to?.products ?? null,
    amountOffByCurrency: Object.fromEntries(
      Object.entries(coupon.currency_options ?? {}).map(([currency, option]) => [
        currency,
        option.amount_off,
      ]),
    ),
  }
}

const DAY_SECONDS = 24 * 60 * 60
/** Live-mode retries stop after 3 days, so an older undelivered event was given up on. */
const RETRIES_END_DAYS = 3
/** Start of the window. Recent enough to be a current problem (Stripe keeps 30 days). */
const UNDELIVERED_SINCE_DAYS = 10

/**
 * Count, by type, the events Stripe gave up delivering between 10 and 3 days ago.
 *
 * One page (100, the API maximum) on purpose, not autopaging: each event carries a
 * full copy of the object it is about, and the rule needs to know that deliveries
 * fail and which types, not an exact total. Only `type` is read from each event.
 */
async function readUndeliveredEvents(stripe: Stripe): Promise<UndeliveredEventSummary> {
  const now = Math.floor(Date.now() / 1000)
  const page = await stripe.events.list({
    delivery_success: false,
    created: {
      gte: now - UNDELIVERED_SINCE_DAYS * DAY_SECONDS,
      lt: now - RETRIES_END_DAYS * DAY_SECONDS,
    },
    limit: 100,
  })
  const byType: Record<string, number> = {}
  for (const event of page.data) byType[event.type] = (byType[event.type] ?? 0) + 1
  return { byType, capped: page.has_more }
}

/**
 * Fetch a read-only snapshot of the account. Base reads run concurrently; each is
 * scope-probed so a permission-denied region degrades to empty rather than
 * aborting. Prices are fetched WITHOUT an `active` filter so both active and
 * inactive prices appear (each carrying its own `active`), and products are
 * expanded inline.
 */
export async function fetchAccountSnapshot(
  stripe: Stripe,
  key: string,
  options?: FetchOptions,
): Promise<StripeAccountSnapshot> {
  const scopeProbe: ScopeGrant[] = []
  const truncated: RuleScope[] = []
  const auditScope: 'base' | 'deep' = options?.deep ? 'deep' : 'base'

  // accountMode is derived LOCALLY from the key prefix (no network call, no
  // dependence on charges_enabled) — see key.ts (key-exposure threat model).
  const accountMode = detectKeyMode(key).mode

  // Effective per-run list cap: the config-file knob when supplied, else the
  // byte-unchanged default. The config schema bounds it to 1..LIST_ITEMS_CEILING
  // (= SDK_AUTOPAGE_MAX - 1), so cap + 1 is always ≤ the SDK autopage ceiling.
  const cap = options?.maxListItems ?? MAX_LIST_ITEMS
  // Lists are fetched at cap + 1 so probeListRegion can distinguish a catalog of
  // exactly the cap (complete) from a larger one (truncated → flagged). cap + 1 is
  // the largest limit autoPagingToArray accepts because cap ≤ SDK_AUTOPAGE_MAX - 1.
  const LIST_LIMIT = cap + 1

  // allSettled (not all): under a TOTAL failure (e.g. an invalid/expired key → every
  // region 401s) Promise.all surfaces the first rejection but leaves the sibling
  // rejections UNHANDLED, and Node then crashes with an uncaught error + stack trace.
  // allSettled awaits every region; we surface the first genuine error afterwards so
  // the audit still aborts. probeRegion has already swallowed permission errors, so any
  // rejection here is a real non-permission failure (auth/transport/5xx) to propagate.
  const settled = await Promise.allSettled([
    probeRegion<Stripe.Account | null>(
      'account',
      // retrieveCurrent() returns the account the API key belongs to (the plan's
      // `accounts.retrieve()` has no zero-arg overload; this is its current-account form).
      () => stripe.accounts.retrieveCurrent(),
      null,
      scopeProbe,
    ),
    probeListRegion<Stripe.WebhookEndpoint>(
      'webhook_endpoints',
      () => stripe.webhookEndpoints.list().autoPagingToArray({ limit: LIST_LIMIT }),
      scopeProbe,
      truncated,
      cap,
    ),
    probeListRegion<Stripe.Price>(
      'prices',
      () =>
        stripe.prices
          // expand currency_options so CROSS_CURRENCY_PRICES / currencyOptions
          // have data (currency_options is omitted from list responses by default).
          .list({ expand: ['data.product', 'data.currency_options'] })
          .autoPagingToArray({ limit: LIST_LIMIT }),
      scopeProbe,
      truncated,
      cap,
    ),
    probeListRegion<Stripe.BillingPortal.Configuration>(
      'billing_portal',
      () => stripe.billingPortal.configurations.list().autoPagingToArray({ limit: LIST_LIMIT }),
      scopeProbe,
      truncated,
      cap,
    ),
    probeRegion<TaxRead | null>(
      'tax',
      async () => {
        // Both reads need tax_settings_read; Promise.all handles both rejections.
        const [settings, hasActiveRegistration] = await Promise.all([
          stripe.tax.settings.retrieve(),
          readHasActiveRegistration(stripe),
        ])
        return { settings, hasActiveRegistration }
      },
      null,
      scopeProbe,
    ),
    // v2 event destinations (EventBridge, Event Grid, v2 webhooks). Read in base
    // since v0.4: `webhook_read` already covers `GET /v2/core/event_destinations`
    // (api-key-permissions.md), so no new permission is asked for. A 404 (the
    // endpoint is not served, e.g. by stripe-mock) marks the region unavailable
    // instead of aborting the audit.
    probeOptionalListRegion<Stripe.V2.Core.EventDestination>(
      'event_destinations',
      // V2ListPromise also exposes autoPagingToArray, so the cap+1 overflow probe applies as-is.
      () => stripe.v2.core.eventDestinations.list().autoPagingToArray({ limit: LIST_LIMIT }),
      scopeProbe,
      truncated,
      cap,
    ),
  ])
  for (const region of settled) {
    if (region.status === 'rejected') throw region.reason
  }
  const [accountR, webhooksR, pricesR, portalR, taxR, destsR] = settled
  // Every region is fulfilled here — the loop above re-threw on any rejection.
  const account = accountR.status === 'fulfilled' ? accountR.value : null
  const webhooks = webhooksR.status === 'fulfilled' ? webhooksR.value : []
  const prices = pricesR.status === 'fulfilled' ? pricesR.value : []
  const portalConfigs = portalR.status === 'fulfilled' ? portalR.value : []
  const taxSettings = taxR.status === 'fulfilled' ? taxR.value : null
  const destinations = destsR.status === 'fulfilled' ? destsR.value : []

  // Deep fan-out — ONLY under `{deep: true}`; `{deep: false}` constructs
  // ZERO deep requests (pinned by a spy-count test). Same allSettled discipline as
  // the base reads: every region settles, permission-denied regions were already
  // reduced to their fallback by probeRegion (null field + `{scope, granted:false}`
  // on scopeProbe), and any surviving rejection is a genuine non-permission failure
  // re-thrown after all regions settle — never an unhandled rejection.
  //
  // Radar is deliberately ABSENT from this fan-out: its verify-gate landed DROPPED
  // (the RADAR_SETUP_INTENTS readability verify-gate — no Radar-settings API object
  // exists). No read is constructed, `radarSettings` stays null, and radar gets NO
  // scopeProbe entry: never-attempted ≠ denied.
  let deepSubs: Stripe.Subscription[] = []
  let deepMeters: Stripe.Billing.Meter[] = []
  let deepCoupons: Stripe.Coupon[] = []
  let undeliveredEvents: UndeliveredEventSummary | null = null
  if (options?.deep) {
    const deepSettled = await Promise.allSettled([
      probeListRegion<Stripe.Subscription>(
        'subscriptions',
        // Default list = non-canceled subscriptions: exactly the fleet the
        // billing-mode migration signal reads (the BILLING_MODE readability verify-gate).
        () => stripe.subscriptions.list().autoPagingToArray({ limit: LIST_LIMIT }),
        scopeProbe,
        truncated,
        cap,
      ),
      probeListRegion<Stripe.Billing.Meter>(
        'meters',
        () => stripe.billing.meters.list().autoPagingToArray({ limit: LIST_LIMIT }),
        scopeProbe,
        truncated,
        cap,
      ),
      probeListRegion<Stripe.Coupon>(
        'coupons',
        // Coupons routed deep (the COUPON_SCOPE readability verify-gate). applies_to and
        // currency_options are omitted from list responses unless expanded.
        () =>
          stripe.coupons
            .list({ expand: ['data.applies_to', 'data.currency_options'] })
            .autoPagingToArray({ limit: LIST_LIMIT }),
        scopeProbe,
        truncated,
        cap,
      ),
      probeRegion<UndeliveredEventSummary | null>(
        'events',
        () => readUndeliveredEvents(stripe),
        null,
        scopeProbe,
      ),
    ])
    for (const region of deepSettled) {
      if (region.status === 'rejected') throw region.reason
    }
    const [subsR, metersR, couponsR, eventsR] = deepSettled
    deepSubs = subsR.status === 'fulfilled' ? subsR.value : []
    deepMeters = metersR.status === 'fulfilled' ? metersR.value : []
    deepCoupons = couponsR.status === 'fulfilled' ? couponsR.value : []
    undeliveredEvents = eventsR.status === 'fulfilled' ? eventsR.value : null
  }

  // Denied deep regions stay null (probeListRegion's [] fallback is ambiguous with
  // a genuinely-empty region, so consult the recorded grant): null = not readable,
  // [] / {total: 0} = readable and empty.
  const grantedScope = (scope: RuleScope): boolean =>
    scopeProbe.some((grant) => grant.scope === scope && grant.granted)

  // The Account object carries no livemode; source it from the first fetched object
  // that does — base regions first, then the deep-fetched objects. Every deep
  // object carries `livemode` too, so a deep-only key with no readable base region still surfaces the real
  // signal to the mode-mismatch security rules (TEST_KEY_DETECTED_LIVE /
  // LIVE_KEY_DETECTED_TEST) instead of falling back to the key prefix — which would
  // compare the prefix against itself and silently never fire. In base mode the deep
  // arrays are [] so their terms are undefined: zero base-mode behavior change.
  // Fall back to the key-prefix mode so a missing signal never fabricates a mismatch.
  const observedLivemode =
    webhooks[0]?.livemode ??
    prices[0]?.livemode ??
    portalConfigs[0]?.livemode ??
    taxSettings?.settings.livemode ??
    destinations[0]?.livemode ??
    deepSubs[0]?.livemode ??
    deepMeters[0]?.livemode ??
    deepCoupons[0]?.livemode
  const livemode = observedLivemode ?? accountMode === 'live'

  const snapshot: StripeAccountSnapshot = {
    auditScope,
    accountMode,
    livemode,
    account: mapAccount(account),
    webhookEndpoints: webhooks.map(mapWebhook),
    prices: prices.map(mapPrice),
    portalConfigurations: portalConfigs.map(mapPortal),
    taxSettings: mapTax(taxSettings),
    subscriptionSummary:
      options?.deep && grantedScope('subscriptions') ? mapSubscriptionSummary(deepSubs) : null,
    meters: options?.deep && grantedScope('meters') ? deepMeters.map(mapMeter) : null,
    // Base region since v0.4. null = refused or not served (see scopeProbe).
    thinEventDestinations: grantedScope('event_destinations')
      ? destinations.map(mapThinDestination)
      : null,
    // Never fetched — RADAR verify-gate DROPPED (see the fan-out comment above).
    radarSettings: null,
    coupons: options?.deep && grantedScope('coupons') ? deepCoupons.map(mapCoupon) : null,
    undeliveredEvents,
    scopeProbe,
    truncated,
  }

  // Single validation chokepoint: a malformed snapshot throws ZodError here
  // rather than reaching the rule engine. (Output type also enforces the
  // schema↔interface mirror at compile time.)
  return stripeAccountSnapshotSchema.parse(snapshot)
}
