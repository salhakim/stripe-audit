/**
 * stripe-audit — webhook rule cluster.
 *
 * Nine pure `(snapshot) => Finding[]` rules over the `webhook_endpoints` (+ `account`)
 * base regions, plus the deep `events` region. Re-grounded against
 * the v1 rule-readability audit (which supersedes the original spec's
 * rule table) and the Stripe API reference:
 *   - `api/webhook_endpoint_object.md` — `enabled_events`, `status`, `url`, `api_version`
 *   - `webhook_endpoints.md` — classic `/v1/webhook_endpoints` (no numeric cap)
 *   - `accounts_object.md` / `api-keys.md` — accountMode (key prefix), account default version
 *
 * Every rule but WEBHOOK_DELIVERIES_FAILING declares `requires` over BASE regions
 * only, so the rest of the cluster derives to base tier. Findings are built via {@link buildFinding} (schema-complete
 * by construction) and cite {@link DOCS}.
 */
import { defineRule } from '../define-rule'
import { STRIPE_API_VERSION } from '../stripe-client'
import type {
  Finding,
  Rule,
  RuleOptions,
  SnapshotWebhookEndpoint,
  StripeAccountSnapshot,
} from '../types'
import { buildFinding } from './_finding'
import { DOCS } from './_docs'
import { majorsBehind } from './version-order'
import { hasActiveRecurringPrice, receivesOwnEvents } from './_shared'

/**
 * Default trip count for {@link WEBHOOK_TOO_MANY_ENDPOINTS} when no
 * `options.threshold` is supplied. A SOFT advisory heuristic over an unusually
 * large *enabled-endpoint* count, not a Stripe limit. Stripe allows up to 16
 * event destinations per account, and a webhook endpoint counts as one
 * (webhooks.md, event-destinations.md); this default trips well before that.
 */
export const DEFAULT_WEBHOOK_ENDPOINT_THRESHOLD = 10

/**
 * How many major releases behind an endpoint may be before
 * {@link WEBHOOK_API_VERSION_MISMATCH} fires, when no `options.threshold` is set.
 * Stripe ships a major about twice a year, so one behind is a normal upgrade cycle.
 */
export const DEFAULT_WEBHOOK_MAJORS_BEHIND = 1

/**
 * How many undelivered events are tolerated before {@link WEBHOOK_DELIVERIES_FAILING}
 * fires, when no `options.threshold` is set. Zero: each one is an event Stripe
 * retried for days and then dropped.
 */
export const DEFAULT_UNDELIVERED_EVENTS = 0

/** Billing-critical events that at least one enabled endpoint should subscribe to. */
export const BILLING_CRITICAL_EVENTS: readonly string[] = [
  'invoice.payment_failed',
  'invoice.payment_action_required',
  'customer.subscription.deleted',
]

const TEST_HOST_EXACT = new Set(['localhost', '127.0.0.1', '0.0.0.0', '::1'])
const TEST_HOST_SUFFIX = [
  '.local',
  '.test',
  '.localhost',
  '.ngrok.io',
  '.ngrok-free.app',
  '.ngrok.app',
]

/** Parse a URL, returning null when it is malformed (the rule then skips it). */
function safeUrl(url: string): URL | null {
  try {
    return new URL(url)
  } catch {
    return null
  }
}

/** True when `host` looks like a local/tunnel/test target unfit for live traffic. */
function isTestHost(host: string): boolean {
  const h = host.toLowerCase()
  if (TEST_HOST_EXACT.has(h)) return true
  return TEST_HOST_SUFFIX.some((suffix) => h.endsWith(suffix))
}

const enabled = (snapshot: StripeAccountSnapshot) =>
  snapshot.webhookEndpoints.filter((ep) => ep.status === 'enabled')

/**
 * True when an ENABLED endpoint serves the same origin + path as `ep`, ignoring the
 * query string. Stripe's version-upgrade guide has you create a second endpoint at
 * the same URL plus a query parameter, then leave the old one disabled
 * (https://docs.stripe.com/webhooks/versioning) — a finished upgrade, not a gap.
 */
function isSuperseded(ep: SnapshotWebhookEndpoint, snapshot: StripeAccountSnapshot): boolean {
  const target = safeUrl(ep.url)
  if (target === null) return false
  return enabled(snapshot).some((other) => {
    const url = safeUrl(other.url)
    return url !== null && url.origin === target.origin && url.pathname === target.pathname
  })
}

/**
 * Events delivered through ENABLED v2 event destinations (EventBridge, Event Grid,
 * or webhook) that receive this account's OWN events. A destination whose
 * `events_from` lists only connected or organization accounts (no `@self`) never
 * sees this account's invoices, so it is not coverage; an absent `events_from`
 * means the owning account. A thin destination names v1 events with a `v1.` prefix
 * (`v1.invoice.payment_failed`), so the prefix is stripped to compare.
 */
function destinationEvents(snapshot: StripeAccountSnapshot): Set<string> {
  return new Set(
    (snapshot.thinEventDestinations ?? [])
      .filter((dest) => dest.status === 'enabled' && receivesOwnEvents(dest))
      .flatMap((dest) => dest.enabledEvents.map((event) => event.replace(/^v1\./, ''))),
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// Rules
// ─────────────────────────────────────────────────────────────────────────────

/** An enabled endpoint subscribing to all events (`*`) — Stripe advises against it. */
export const WEBHOOK_SELECT_ALL: Rule = defineRule({
  id: 'WEBHOOK_SELECT_ALL',
  name: 'Webhook endpoint subscribes to all events',
  severity: 'medium',
  category: 'webhooks',
  requires: ['webhook_endpoints'],
  check: (snapshot) =>
    enabled(snapshot)
      .filter((ep) => ep.enabledEvents.includes('*'))
      .map((ep) =>
        buildFinding(WEBHOOK_SELECT_ALL, {
          title: `Webhook endpoint subscribes to all events (*)`,
          description: `Enabled endpoint ${ep.url} subscribes to all event types (\`*\`). Stripe recommends against this: every event on the account is sent to your server, which puts undue load on it, and the subscription no longer documents which events your handler depends on.`,
          remediation:
            'Subscribe the endpoint to the explicit list of events it handles. Reserve `*` for debugging.',
          docsUrl: DOCS.webhooks,
          affectedResourceId: ep.id,
          affectedResourceType: 'webhook_endpoint',
        }),
      ),
})

/** A disabled endpoint — receives nothing, so any event it was meant to handle is dropped. */
export const WEBHOOK_ENDPOINT_DISABLED: Rule = defineRule({
  id: 'WEBHOOK_ENDPOINT_DISABLED',
  name: 'Webhook endpoint is disabled',
  severity: 'high',
  category: 'webhooks',
  requires: ['webhook_endpoints'],
  check: (snapshot) =>
    snapshot.webhookEndpoints
      .filter((ep) => ep.status === 'disabled' && !isSuperseded(ep, snapshot))
      .map((ep) =>
        buildFinding(WEBHOOK_ENDPOINT_DISABLED, {
          title: `Webhook endpoint is disabled`,
          description: `Endpoint ${ep.url} is disabled, so Stripe makes no delivery attempts to it, and no enabled endpoint serves the same URL path. Any handler that relied on it is receiving nothing. Someone may have disabled it, or Stripe did: it disables an endpoint whose deliveries keep failing for several days.`,
          remediation:
            'Check that the receiver returns a 2xx status, then re-enable the endpoint, or delete it if it is obsolete so it no longer reads as a coverage gap.',
          docsUrl: DOCS.manageWebhooks,
          affectedResourceId: ep.id,
          affectedResourceType: 'webhook_endpoint',
        }),
      ),
})

/**
 * An unusually large number of ENABLED endpoints (soft advisory). Trip count comes
 * from `options.threshold` (the engine's optional `check` 2nd arg) and falls back
 * to {@link DEFAULT_WEBHOOK_ENDPOINT_THRESHOLD} when unset.
 */
export const WEBHOOK_TOO_MANY_ENDPOINTS: Rule = defineRule({
  id: 'WEBHOOK_TOO_MANY_ENDPOINTS',
  name: 'Unusually many enabled webhook endpoints',
  severity: 'low',
  category: 'webhooks',
  requires: ['webhook_endpoints'],
  check: (snapshot: StripeAccountSnapshot, options?: RuleOptions): Finding[] => {
    // Only a finite, non-negative number tunes the advisory. A NaN/Infinity or
    // negative override (e.g. `{ threshold: NaN }` or `-1`) would otherwise turn a
    // soft heuristic into a false-positive machine (`count <= NaN` is always false;
    // a negative threshold fires on any account with ≥1 endpoint), so it falls back
    // to the documented built-in default instead.
    const override = options?.threshold
    const threshold =
      typeof override === 'number' && Number.isFinite(override) && override >= 0
        ? override
        : DEFAULT_WEBHOOK_ENDPOINT_THRESHOLD
    const count = enabled(snapshot).length
    if (count <= threshold) return []
    return [
      buildFinding(WEBHOOK_TOO_MANY_ENDPOINTS, {
        title: `Unusually many enabled webhook endpoints (${count})`,
        description: `${count} enabled webhook endpoints exceed the advisory threshold of ${threshold}. A sprawl of endpoints is hard to keep version-consistent and is often a sign of stale test/integration endpoints left in place.`,
        remediation:
          'Audit the endpoint list and remove any that are no longer needed. To tune this advisory, set `ruleOptions.WEBHOOK_TOO_MANY_ENDPOINTS.threshold` in your stripe-audit config.',
        docsUrl: DOCS.webhookEndpoints,
        affectedResourceId: null,
        affectedResourceType: 'account',
      }),
    ]
  },
})

/** Two or more ENABLED endpoints pointing at the same URL — duplicate delivery / config drift. */
export const WEBHOOK_DUPLICATE_URL: Rule = defineRule({
  id: 'WEBHOOK_DUPLICATE_URL',
  name: 'Duplicate webhook endpoint URL',
  severity: 'medium',
  category: 'webhooks',
  requires: ['webhook_endpoints'],
  check: (snapshot) => {
    const byUrl = new Map<string, number>()
    for (const ep of enabled(snapshot)) {
      byUrl.set(ep.url, (byUrl.get(ep.url) ?? 0) + 1)
    }
    const findings: Finding[] = []
    for (const [url, count] of byUrl) {
      if (count > 1) {
        findings.push(
          buildFinding(WEBHOOK_DUPLICATE_URL, {
            title: `Duplicate webhook endpoint URL`,
            description: `${count} enabled endpoints deliver to the same URL ${url}. Duplicate endpoints double-deliver every event and usually mean a forgotten copy is still live.`,
            remediation:
              'Consolidate to a single endpoint per URL and delete the duplicates, or give each a distinct URL if duplication is intentional.',
            docsUrl: DOCS.webhookEndpoints,
            affectedResourceId: null,
            affectedResourceType: 'webhook_endpoint',
          }),
        )
      }
    }
    return findings
  },
})

/** A non-HTTPS endpoint URL while the account is in LIVE mode — events sent in the clear. */
export const WEBHOOK_INSECURE_URL: Rule = defineRule({
  id: 'WEBHOOK_INSECURE_URL',
  name: 'Insecure (non-HTTPS) webhook URL in live mode',
  severity: 'high',
  category: 'webhooks',
  requires: ['webhook_endpoints'],
  check: (snapshot) => {
    if (snapshot.accountMode !== 'live') return []
    return snapshot.webhookEndpoints
      .filter((ep) => {
        const parsed = safeUrl(ep.url)
        return parsed !== null && parsed.protocol !== 'https:'
      })
      .map((ep) =>
        buildFinding(WEBHOOK_INSECURE_URL, {
          title: `Insecure (non-HTTPS) webhook URL`,
          description: `Endpoint ${ep.url} uses a non-HTTPS scheme while the audit key is live. Stripe requires HTTPS for live-mode endpoints, so this endpoint cannot receive live events, and any payload sent over plain HTTP could be read or altered in transit.`,
          remediation:
            'Serve the receiver over HTTPS with a valid certificate and update the endpoint URL to an `https://` origin.',
          docsUrl: DOCS.webhooks,
          affectedResourceId: ep.id,
          affectedResourceType: 'webhook_endpoint',
        }),
      )
  },
})

/** No enabled endpoint subscribes some billing-critical event — silent revenue gaps. */
export const WEBHOOK_SELECTION_REQUIRED_MISSED: Rule = defineRule({
  id: 'WEBHOOK_SELECTION_REQUIRED_MISSED',
  name: 'Billing-critical webhook events are not subscribed',
  severity: 'high',
  category: 'webhooks',
  requires: ['webhook_endpoints', 'prices'],
  check: (snapshot) => {
    // These events only matter to an account that sells subscriptions. One-time
    // sales never raise invoice.payment_failed or customer.subscription.deleted.
    if (!hasActiveRecurringPrice(snapshot)) return []
    const enabledEndpoints = enabled(snapshot)
    // Only flag MISSING coverage among endpoints that exist — an account with zero
    // enabled endpoints is a different concern, not "your webhooks miss criticals".
    if (enabledEndpoints.length === 0) return []
    // A `*` subscription on any enabled endpoint covers every event.
    if (enabledEndpoints.some((ep) => ep.enabledEvents.includes('*'))) return []
    // Events also reach you through v2 event destinations (read in base mode) that
    // receive this account's own events (`@self`). The rule does not REQUIRE the
    // region: when it could not be read, endpoints alone are judged and the text
    // says destinations were not checked.
    const viaDestinations = destinationEvents(snapshot)
    if (viaDestinations.has('*')) return []
    const covered = new Set([
      ...enabledEndpoints.flatMap((ep) => ep.enabledEvents),
      ...viaDestinations,
    ])
    const missing = BILLING_CRITICAL_EVENTS.filter((evt) => !covered.has(evt))
    if (missing.length === 0) return []
    return [
      buildFinding(WEBHOOK_SELECTION_REQUIRED_MISSED, {
        title: `Billing-critical webhook events are not subscribed`,
        description: `No enabled endpoint or event destination subscribes to: ${missing.join(', ')}. Without these, failed payments and cancellations never reach your systems, so churn and dunning go unhandled.${
          snapshot.thinEventDestinations === null
            ? ' This run could not read v2 event destinations (the key was refused, or Stripe did not serve the endpoint); if you receive these events through one, including EventBridge or Event Grid, check it there.'
            : ''
        }`,
        remediation: `Subscribe at least one enabled endpoint to each billing-critical event (${BILLING_CRITICAL_EVENTS.join(', ')}).`,
        docsUrl: DOCS.webhooks,
        affectedResourceId: null,
        affectedResourceType: 'account',
      }),
    ]
  },
})

/** An endpoint pointing at a localhost/tunnel/test host while the account is LIVE. */
export const WEBHOOK_TEST_ENDPOINT_IN_LIVE: Rule = defineRule({
  id: 'WEBHOOK_TEST_ENDPOINT_IN_LIVE',
  name: 'Test/local webhook endpoint on a live account',
  severity: 'high',
  category: 'webhooks',
  requires: ['webhook_endpoints'],
  check: (snapshot) => {
    if (snapshot.accountMode !== 'live') return []
    return snapshot.webhookEndpoints
      .filter((ep) => {
        const parsed = safeUrl(ep.url)
        return parsed !== null && isTestHost(parsed.hostname)
      })
      .map((ep) =>
        buildFinding(WEBHOOK_TEST_ENDPOINT_IN_LIVE, {
          title: `Test/local webhook endpoint on a live account`,
          description: `Endpoint ${ep.url} targets a local or tunnel host (e.g. localhost / ngrok / *.test) on a live account. Live events are being routed to a development target — they will be lost in production.`,
          remediation:
            'Point live endpoints at a production HTTPS origin. Use test-mode keys and local tunnels for development, never the live account.',
          docsUrl: DOCS.webhooks,
          affectedResourceId: ep.id,
          affectedResourceType: 'webhook_endpoint',
        }),
      )
  },
})

/**
 * An enabled endpoint pinned MORE THAN `options.threshold` major releases (default
 * {@link DEFAULT_WEBHOOK_MAJORS_BEHIND}) behind the latest Stripe version the audit
 * knows ({@link STRIPE_API_VERSION}, the SDK's LatestApiVersion).
 *
 * The account's TRUE default version is not observable through stripe-node — an
 * "unpinned" client still sends `Stripe-Version: DEFAULT_API_VERSION` — so the SDK
 * pin is the comparison baseline (the latest the tool is aware of). A null endpoint
 * api_version means "not pinned" (inherits the account default) → never a mismatch.
 *
 * Counted in MAJORS because Stripe documents every monthly release within a major as
 * non-breaking; a date comparison would flag an endpoint that is weeks behind and has
 * nothing to fix. The version of an existing endpoint cannot be changed, so the
 * remediation is Stripe's parallel-endpoint migration, not an in-place edit.
 */
export const WEBHOOK_API_VERSION_MISMATCH: Rule = defineRule({
  id: 'WEBHOOK_API_VERSION_MISMATCH',
  name: 'Webhook endpoint pinned to an outdated API version',
  severity: 'medium',
  category: 'webhooks',
  requires: ['webhook_endpoints'],
  check: (snapshot: StripeAccountSnapshot, options?: RuleOptions): Finding[] => {
    // Same guarded-override idiom as WEBHOOK_TOO_MANY_ENDPOINTS.
    const override = options?.threshold
    const threshold =
      typeof override === 'number' && Number.isFinite(override) && override >= 0
        ? override
        : DEFAULT_WEBHOOK_MAJORS_BEHIND
    return enabled(snapshot).flatMap((ep) => {
      // null = not pinned (inherits the account default) or not a version we can
      // place on the ladder → not determinable, so never a mismatch.
      const behind = majorsBehind(ep.apiVersion, STRIPE_API_VERSION)
      if (behind === null || behind <= threshold) return []
      return [
        buildFinding(WEBHOOK_API_VERSION_MISMATCH, {
          title: `Webhook endpoint pinned ${behind} major API version${behind === 1 ? '' : 's'} behind`,
          description: `Endpoint ${ep.url} is pinned to API version ${ep.apiVersion}, ${behind} major release${behind === 1 ? '' : 's'} behind the latest the audit knows (${STRIPE_API_VERSION}). Each major can contain breaking changes, so the event shapes it receives drift from newer integration code.`,
          remediation:
            "An existing endpoint's API version cannot be changed. Create a second endpoint at the new version, run both in parallel while you confirm your handler, then disable the old one. Or move to thin events, which are not versioned.",
          docsUrl: DOCS.webhookVersioning,
          affectedResourceId: ep.id,
          affectedResourceType: 'webhook_endpoint',
        }),
      ]
    })
  },
})

/**
 * Events this account's own endpoints or destinations subscribe to that Stripe
 * retried and then gave up on. This is the early warning before Stripe disables the
 * endpoint and WEBHOOK_ENDPOINT_DISABLED fires.
 *
 * `delivery_success=false` also covers deliveries to endpoints that belong to
 * Connect platforms or installed apps, which the account can neither list nor fix.
 * So only event types that one of the account's OWN endpoints or destinations
 * subscribes to are counted, and the text says some may still belong to an app.
 * Disabled endpoints count as subscribers: Stripe may have disabled the very
 * endpoint that dropped the events.
 */
export const WEBHOOK_DELIVERIES_FAILING: Rule = defineRule({
  id: 'WEBHOOK_DELIVERIES_FAILING',
  name: 'Webhook events are not being delivered',
  severity: 'medium',
  category: 'webhooks',
  requires: ['webhook_endpoints', 'events'],
  check: (snapshot: StripeAccountSnapshot, options?: RuleOptions): Finding[] => {
    const summary = snapshot.undeliveredEvents
    // null = region unreadable/denied (deep fetch degraded), never a finding.
    if (summary === null) return []
    // Same guarded-override idiom as WEBHOOK_TOO_MANY_ENDPOINTS.
    const override = options?.threshold
    const threshold =
      typeof override === 'number' && Number.isFinite(override) && override >= 0
        ? override
        : DEFAULT_UNDELIVERED_EVENTS
    const subscribed = destinationEvents(snapshot)
    for (const ep of snapshot.webhookEndpoints)
      for (const event of ep.enabledEvents) subscribed.add(event)
    const own = Object.entries(summary.byType)
      .filter(([type]) => subscribed.has('*') || subscribed.has(type))
      .sort(([a, x], [b, y]) => y - x || a.localeCompare(b))
    const count = own.reduce((sum, [, n]) => sum + n, 0)
    if (count <= threshold) return []
    const total = `${count}${summary.capped ? '+' : ''}`
    const one = total === '1'
    const shown = own.slice(0, 5).map(([type, n]) => `${type} (${n})`)
    const more = own.length - shown.length
    const critical = own.map(([type]) => type).filter((t) => BILLING_CRITICAL_EVENTS.includes(t))
    return [
      buildFinding(WEBHOOK_DELIVERIES_FAILING, {
        title: `${total} webhook event${one ? ' was' : 's were'} never delivered`,
        description:
          `${total} event${one ? '' : 's'} created 3 to 10 days ago never reached at least one endpoint that ` +
          `should have received ${one ? 'it' : 'them'}, and Stripe's automatic retries are over: ` +
          `${shown.join(', ')}${more > 0 ? ` and ${more} more type${more === 1 ? '' : 's'}` : ''}. ` +
          (critical.length > 0
            ? `That includes billing-critical events (${critical.join(', ')}), so failed payments or ` +
              `cancellations may not have reached your systems. `
            : '') +
          `Stripe disables an endpoint whose deliveries keep failing for several days. Stripe's count also ` +
          `covers endpoints owned by connected platforms and apps, so some of these may not be yours.`,
        remediation:
          'Open the endpoint under Workbench → Webhooks to see the failed deliveries and the response your ' +
          'server gave. Make the handler return a 2xx status before doing slow work, then process the missed ' +
          'events by listing them with `delivery_success=false`. Delete the endpoint if nothing uses it.',
        docsUrl: DOCS.undeliveredEvents,
        affectedResourceId: null,
        affectedResourceType: 'account',
      }),
    ]
  },
})

/** The webhook rule cluster, in stable order. Aggregated into ALL_RULES by `index.ts`. */
export const webhookRules: Rule[] = [
  WEBHOOK_SELECT_ALL,
  WEBHOOK_ENDPOINT_DISABLED,
  WEBHOOK_TOO_MANY_ENDPOINTS,
  WEBHOOK_DUPLICATE_URL,
  WEBHOOK_INSECURE_URL,
  WEBHOOK_SELECTION_REQUIRED_MISSED,
  WEBHOOK_TEST_ENDPOINT_IN_LIVE,
  WEBHOOK_API_VERSION_MISMATCH,
  WEBHOOK_DELIVERIES_FAILING,
]
