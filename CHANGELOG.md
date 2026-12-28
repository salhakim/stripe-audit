# Changelog

All notable changes to **stripe-audit** are documented here.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and
this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.5.0] — 2026-12-28

Catches webhook events that never arrive, and runs the GitHub Action on one audit
instead of two. **49 rules** (36 `base` + 13 `deep`). Still read-only — it **never
writes to Stripe** — and no permission becomes required.

**Upgrading:** nothing to change. To use the new `--deep` rule, add the optional
**Events** read permission to your key; without it the rule is skipped.

### Added

- **`WEBHOOK_DELIVERIES_FAILING`** (`--deep`, medium): events Stripe retried and then
  gave up delivering to your endpoints. It fires before Stripe disables a failing
  endpoint. It needs the **Events** read permission (`event_read`), which is
  optional: without it the rule is skipped and the rest of the audit is unchanged.
  Events contain copies of customer data, so read the note in
  `docs/scopes-reference.md` before granting it. The audit keeps only a count per
  event type.
- The snapshot has a new `undeliveredEvents` field and rules can require a new
  `events` region. A TypeScript plugin that builds its own test snapshot needs
  `undeliveredEvents: null`.
- **`--markdown-file <path>`** also writes the report as Markdown, from the same
  audit that prints JSON (or any other format).

### Changed

- **The GitHub Action audits once instead of twice.** The gate and the Markdown
  report now come from one audit, so they can't disagree, and Stripe gets half the
  requests. If `version` pins 0.4.0 or older, the Action still audits twice.
  When an audit doesn't complete, the summary and PR comment say so instead of
  being empty.
- `WEBHOOK_ENDPOINT_DISABLED` says that Stripe itself disables an endpoint whose
  deliveries keep failing.
- `WEBHOOK_HIGH_FAILURE_RATE` is no longer listed as impossible to build: the Events
  API does report undelivered events, and the new rule uses it.

### Security

- **Releases publish through npm trusted publishing.** `release.yml` no longer
  reads an npm token: npm accepts a publish only from this repository's
  `release.yml` running in the approved `release` environment, using a
  short-lived OIDC credential. There is no long-lived npm token to leak or
  rotate, and the secrets test now fails CI if a workflow uses `NPM_TOKEN` again.

## [0.4.0] — 2026-12-22

Stripe API **Endive**, seven new rules, and an accuracy pass over the existing ones.
**48 rules** (36 `base` + 12 `deep`). Still read-only — it **never writes to Stripe**
— and no new key permissions.

**Upgrading:** false findings disappear, so scores usually rise. `--fail-on high` can
newly fail a run through `TAX_NO_ACTIVE_REGISTRATIONS`, or a `--deep` run through
`SUBSCRIPTION_INVOICE_FINALIZATION_FAILED`. If you
gate on a baseline, regenerate it. A key that can read nothing now exits `3`.

### Added

- **`stripe-audit mcp` — an MCP server for AI agents.** Claude Code, Cursor and
  other MCP clients can call four read-only tools: `audit` (the account behind
  the server's `STRIPE_SECRET_KEY`), `audit_demo`, `list_rules` and
  `explain_rule`. Reports come back as structured data matching
  `schemas/report.schema.json`. The key is read from the server's environment,
  never passed as a tool argument, and never echoed. Example:
  `claude mcp add stripe-audit -e STRIPE_SECRET_KEY=rk_live_… -- npx -y stripe-audit mcp`.
  See `docs/agents.md`.
- **`--explain <RULE>`** prints what a rule checks, why it matters, how to fix it,
  the read permission it needs and its Stripe docs link. No key needed;
  `--output json` returns an object. Works for rules deliberately not built too.
  The MCP `explain_rule` tool returns the same.
- **`llms.txt` and `llms-full.txt`** ship in the package and the repo: an index of
  the docs for AI agents, and every rule's text in one file.
- **A published contract for `--output json`.** `schemas/report.schema.json`
  (JSON Schema, draft-07) describes the report, and every report now carries
  `schemaVersion: 1`. The version changes only on a breaking change; new optional
  fields, rule ids and regions are additive. The library exports the same
  contract as `AuditResultSchema` (zod) and `reportJsonSchema()`.
- **`TAX_NO_ACTIVE_REGISTRATIONS`** (`high`, `configuration`, `base`) — Stripe Tax is
  active but no tax registration is. Without a registration in the customer's
  location, Stripe's calculation returns zero tax. Reads
  `GET /v1/tax/registrations?status=active` with the `tax_settings_read` permission
  the audit already asks for, and keeps only a yes/no.
- **`TAX_HEAD_OFFICE_INCOMPLETE`** (`medium`, `configuration`, `base`) — a US head
  office with only a country, or a country and state. Stripe can't calculate US tax
  from that, even when the settings report `active`.
- **`PORTAL_NO_RETURN_URL`** (`low`, `billing`, `base`) — the default customer portal
  has no default return URL, so it shows no link back to your site.
- **`PAUSE_ON_FAILURE_WILL_CANCEL`** (`medium`, `billing`, `deep`) — inferred, and
  labelled so. Subscriptions paused after a failed payment show the account pauses
  on payment failure; subscriptions Stripe can't pause (classic billing mode,
  `send_invoice`, an attached schedule or billing schedule) are canceled instead
  after the final failure. Counts only.
- **`COUPON_RESTRICTED_TO_INACTIVE_PRODUCTS`** (`low`, `pricing`, `deep`) — a valid
  coupon restricted to products that are all inactive gives no discount.
- **`SUBSCRIPTION_INVOICE_FINALIZATION_FAILED`** (`high`, `billing`, `deep`) — flags
  subscriptions whose latest invoice failed to finalize. It stays a draft that cannot
  be paid while the subscription stays `active`. Reads the `collection_details` field
  Stripe added in the pinned version.
- **`SUBSCRIPTIONS_PAUSED`** (`low`, `billing`, `deep`) — reports subscriptions in the
  `paused` status, broken down by reason. Stripe can now pause automatically after a
  failed payment, and a paused subscription generates no invoices to retry.
- **`ruleOptions` in the config file.** Findings already told you to set
  `options.threshold`, but nothing passed options to a rule. Now it works for the four
  rules with a threshold, and for plugin rules.
- **Stripe's own permission ids** (`webhook_read`, `plan_read`, …) in the onboarding
  panel, error messages, README and scopes reference.
- **`denied` in JSON output** — the regions the key was refused. Present only when
  there is at least one.

### Changed

- **A `--category` filter that matches no rules now exits `2`.**
  `--category payments` (no rule is in that category yet) used to audit nothing
  and grade 100/A. A `--severity` filter no rule has still runs, with a note on
  stderr: no built-in rule is `critical` any more, and `--severity critical` in a
  CI gate should keep meaning "no critical findings".
- **`--list-rules --output json` carries each rule's text.** Every active entry
  now also has `name`, `requires`, `permissions`, `what`, `why`, `fix` and
  `docsUrl`. The existing fields are unchanged.
- **Shorter README, reorganized docs.** The README is a 150-line front door.
  New `docs/ci.md` (the Action's inputs and outputs, CI recipes) and
  `docs/configuration.md` (config file, suppressions, thresholds, API settings)
  take the detail it carried. `COVERAGE.md` is merged into `docs/rules.md`, and
  maintainer-only docs (release runbook, maintenance manual, readability
  verdicts) no longer ship in the package.
- **`docs/rules.md` is generated from the rule catalog**, so its fix text always
  matches what a finding prints. 31 of 48 entries had drifted.
- **`--quiet` and `--only-failures` are hidden from `--help`.** They never did
  anything. They are still accepted, with a deprecation notice on stderr.
- **Repeated findings are grouped, and the score counts each rule once.** A rule
  that hits 200 prices is one entry with a count and sample ids in the console,
  Markdown and HTML reports, and deducts its severity weight once. Before, it
  deducted 200 times and floored the score at 0. JSON output still lists every
  finding, so `--ignore RULE_ID:resource` and baselines work as before. Scores
  usually rise.
- **Pinned to Stripe API `2026-12-16.endive`** on `stripe@^23.4`.
- **`WEBHOOK_API_VERSION_MISMATCH` counts major releases, not dates.** It fires when an
  endpoint is more than one major behind. Monthly releases within a major are
  non-breaking, so being a few weeks behind is no longer a finding. The fix no longer
  suggests changing an endpoint's version in place, which Stripe does not allow.
- **`SUBSCRIPTION_COLLECTION_PAUSED`** says how many pauses have no end date.
- **Severity changes from a review against Stripe's docs.** No built-in rule is
  `critical` any more:
  - `WEBHOOK_SELECT_ALL` `critical` → `medium`. Stripe advises against `*` because of
    server load, not lost events.
  - `TEST_KEY_DETECTED_LIVE` `critical` → `high`.
  - `ALL_PRICES_INACTIVE` `high` → `medium`. It now says the product "cannot be bought
    by price ID", since prices created inline with `price_data` are always inactive.
  - `BILLING_MODE_NOT_MIGRATED` `medium` → `low`. Stripe does not require migration.
  - `DEFAULT_PRICE_MISSING_OR_INACTIVE` `medium` → `low`.
  - `WEBHOOK_TOO_MANY_ENDPOINTS` `medium` → `low`.
- **`--deep` no longer asks for an "Event Destinations" permission.** There isn't one;
  `webhook_read` covers it.
- **Every audit now reads v2 event destinations**, not just `--deep`, with the same
  `webhook_read` permission. `WEBHOOK_SELECTION_REQUIRED_MISSED` counts a destination
  that receives your own events in a base run. If Stripe does not serve the endpoint
  (HTTP 404), the region is marked unavailable: rules that need it are skipped, never
  passed, `RESTRICTED_KEY_PERMISSION_PROBE` says so without asking you to grant
  anything, and the audit carries on.
- **GitHub Action: sticky PR comment now runs on `actions/github-script` v9**
  (was v7.1.0, which runs on the deprecated Node 20 runtime), still pinned by
  commit SHA. GitHub-hosted runners need no change. **Self-hosted runners must
  be on Actions Runner v2.327.1 or newer**, the minimum for the Node 24 action
  runtime. The comment script uses only `github.paginate` and
  `github.rest.issues.*`, which v9 leaves unchanged.

### Removed

- **`TAX_NOT_ENABLED`.** Stripe returns tax settings for every account, so this rule
  could only fire when the key was refused access to them. `TAX_SETTINGS_PENDING`
  reports the real condition. An ignore entry for the old id is now harmless.
- **`EVENT_DESTINATIONS_NOT_AUDITED`.** It only said base mode skipped event
  destinations, and base mode now reads them. An ignore entry for it is now harmless.

### Fixed

- **A refused permission is no longer reported as a problem with your account.** With a
  key that could not read Account, the audit reported "Account is not able to create
  charges" (`high`) and failed CI, although it had read nothing. The same happened for
  the customer portal, tax, branding and statement-descriptor rules. Those rules are
  now skipped (`scope-not-granted`), and the grade is marked `(partial)` in every
  report format.
- **`PRICE_TAX_BEHAVIOR_UNSPECIFIED`** no longer fires when the account has a default
  tax behavior, which Stripe applies to those prices.
- **`TAX_SETTINGS_PENDING`** no longer fires when Avalara, Anrok or Sphere is the
  account's tax provider.
- **`WEBHOOK_ENDPOINT_DISABLED`** no longer flags the old endpoint left disabled at the
  end of Stripe's documented version upgrade.
- **`WEBHOOK_SELECTION_REQUIRED_MISSED`** counts events delivered through v2 event
  destinations in a `--deep` run, and says so when a base run could not check them.
- **Fewer false findings on accounts that don't sell subscriptions.**
  `NO_CUSTOMER_PORTAL` and `WEBHOOK_SELECTION_REQUIRED_MISSED` now need at least one
  active recurring price.
- **An event destination counts as coverage only if it receives your own events.**
  `WEBHOOK_SELECTION_REQUIRED_MISSED` and `METER_ERROR_NOT_MONITORED` ignore a
  destination whose `events_from` lists only connected or organization accounts.
- **Tax-behavior rules fire only when tax is calculated.** `PRICE_TAX_BEHAVIOR_UNSPECIFIED`
  needs Stripe Tax to be `active` or a third-party tax provider. `DEFAULT_TAX_BEHAVIOR_UNSET`
  also needs at least one active price without its own tax behavior, and no longer says
  "Stripe Tax is set up" when it isn't.
- **`DEFAULT_PRICE_MISSING_OR_INACTIVE`** no longer fires on products with no default
  price, which is normal for products created through the API. It fires only when the
  default price is inactive.
- **`TRIAL_WITHOUT_PAYMENT_COLLECTION`** counts only trials with no payment method on
  the subscription, and says the customer's own default payment method can't be seen.
- **`PORTAL_PRORATION_NONE_ON_UPDATE`** no longer fires when the portal lets customers
  change nothing.
- **`CROSS_CURRENCY_PRICES`** no longer counts a price's own currency as an extra
  currency option.
- **Coupon fixes you can actually apply.** `HIGH_PERCENT_COUPON`, `HIGH_AMOUNT_COUPON` and
  `FOREVER_COUPON_STILL_VALID` told you to set `redeem_by` or `max_redemptions`, which a
  coupon can't be updated with. They now say to delete the coupon (existing discounts
  stay) or deactivate its promotion codes.
- **`HIGH_AMOUNT_COUPON`** shows zero-decimal currencies correctly (50000 JPY was shown
  as "500.00 JPY") and checks each `currency_options` amount too.
- **Coupon product restrictions are read.** `applies_to` is only returned when
  expanded, so `FOREVER_COUPON_STILL_VALID` reported every coupon as applying to all
  products.
- **`BILLING_MODE_NOT_MIGRATED`** points to `POST /v1/subscriptions/:id/migrate` or the
  Dashboard. A subscription update can't change the billing mode.
- **Fix text corrected** for `WEBHOOK_INSECURE_URL` (Stripe already requires HTTPS for
  live endpoints) and `MULTIPLE_ACTIVE_PRICES_PER_PRODUCT` (Stripe has no
  one-price-per-cadence rule).
- Documentation links that Stripe has moved.
- **Release smoke gate fails closed on a run that never audited.** The
  pre-publish smoke in `release.yml` treated any non-zero exit as "the broken
  reference account was flagged", so a missing `STRIPE_AUDIT_RELEASE_KEY`
  (exit `2`, config error) or a rejected key (exit `3`) would have let the
  publish proceed. The gate now requires the key to be set and passes **only**
  on exit `1` (findings at/above `--fail-on high`); exit `0`, `2` and `3` all
  block the release.

### Security

- **`--list-rules --output json` no longer prints internal file paths.** Each
  dropped rule's `evidence` now links to the public Stripe page that shows why it
  can't be built. Two rule-verification docs had the same internal links. The
  export check now refuses any path into the private docs cache.
- **Hardened the publish job.** `release.yml` no longer restores an npm
  dependency cache (`package-manager-cache: false`) and installs with
  `npm ci --ignore-scripts`, so neither a poisoned cache entry nor a
  third-party install script runs alongside the OIDC provenance token and the
  npm token. This follows `actions/setup-node`'s documented publish posture.
- **The release job runs in a protected `release` environment.** Its secrets
  (`STRIPE_AUDIT_RELEASE_KEY`, `NPM_TOKEN`) are environment secrets that only
  `main` can reach, and only after a maintainer approves the run. Each secret is
  exported to a single step, and checkout no longer persists credentials. A new
  test (`test/workflow-secrets-posture.test.ts`) fails CI if a workflow adds a
  `pull_request_target` / `workflow_run` trigger, widens where a secret is
  visible, or drops the environment.
- **`zod` floor raised to `^4.6.6`.** Older zod versions can exhaust memory
  validating oversized collections. A fresh install already resolved a fixed
  version; the higher floor stops an older zod already in a project from being
  reused.

## [0.3.0] — 2026-07-29

Rule-catalog re-grounding: **43 rules** (35 `base` + 8 `deep`), up from 40. Three
new subscription-health rules, richer coupon findings, and a dropped registry
that now explains itself. Still read-only — it **never writes to Stripe**. No
breaking changes; no new key permissions (every new rule reads the existing
Subscriptions deep scope).

### Added

- **`TRIAL_WITHOUT_PAYMENT_COLLECTION`** (`medium`, `billing`, `deep`) — flags
  trialing subscriptions whose `trial_settings.end_behavior.missing_payment_method`
  is `cancel` or `pause`. Those trials end with no invoice raised: the
  subscription is silently canceled or paused, so there is no failed payment, no
  dunning, and nothing for revenue recovery to retry. **This rule was previously
  listed as impossible to build** — see Changed.
- **`SUBSCRIPTION_COLLECTION_PAUSED`** (`medium`, `billing`, `deep`) — flags
  subscriptions carrying `pause_collection`. Stripe leaves the status unchanged
  while collection is paused, so a paused subscription still reads `active` in
  the Dashboard and in every status-based view. A pause with no `resumes_at`
  runs until someone unsets it by hand.
- **`SUBSCRIPTIONS_PAST_DUE_ACCUMULATING`** (`low`, `billing`, `deep`) — reports
  subscriptions in `past_due` / `unpaid`. Deliberately advisory: it points at
  the retry configuration to verify rather than asserting a misconfiguration,
  because the retry policy is Dashboard-only and not readable by this audit.
- **Coupon blast radius.** `FOREVER_COUPON_STILL_VALID` findings now state
  whether the coupon applies to ALL products or is scoped to N, read from
  `applies_to.products`.
- **`--list-rules` explains every drop.** Each dropped rule now shows a
  **category** — `api-gap` (only a Stripe API change moves it), `scope-gated`
  (adding a read region moves it), or `low-value` — plus, where one exists, the
  condition that would make it worth revisiting.

### Changed

- **A dropped rule shipped instead.** `TRIAL_WITHOUT_PAYMENT_COLLECTION` had
  been listed as dropped with the reason "the trial payment-collection setting
  is not readable via the API". That was wrong: the field is a plain enum on the
  subscription object the audit already fetches. It is now an active rule
  (`docs/verify-gates/TRIAL_END_BEHAVIOR.md`).
- **`COUPON_FOREVER_ON_ALL_PRICES`'s reason was wrong too.** It claimed no
  coupon-to-price linkage exists. Product-level linkage does exist
  (`applies_to.products`); price-level does not. It stays dropped — but as
  `low-value`, because `FOREVER_COUPON_STILL_VALID` now reports that blast
  radius already.
- **The dropped registry is re-grounded at 14 entries**, each carrying an
  `evidence` pointer to the specific Stripe documentation page behind it rather
  than a generic reference. Two entries tracked only in prose
  (`STRIPE_VERSION_ECHO`, `INVOICE_WINDOW_NOT_USED`) are now in the registry.
- `CUSTOMER_DEFAULT_CURRENCY_MISSING` is categorized `low-value`, not an API
  gap: `account.default_currency` is non-nullable, so the condition it would
  flag cannot occur.

### Fixed

- **COVERAGE.md is now guarded against census drift.** `npm run check:docs`
  gained Check D, which reconciles COVERAGE's rule-ID set against the live
  registry in both directions. Nothing previously checked that surface, which is
  how a rule listed in the coverage census while absent from the shipped
  registry survived two weeks and a release.

## [0.2.3] — 2026-07-14

Security patch for the Markdown reporter, plus a version-reporting fix. No
functional changes to the audit — same 40 rules, still read-only; it **never
writes to Stripe**.

### Security

- **Complete output-escaping in the Markdown reporter.** The Markdown escaper
  neutralized the `|` table delimiter with a backslash but did not escape the
  backslash itself first, so an account-controlled value containing `\|` (a
  coupon or product name, a webhook URL) could break out of a table cell in a
  rendered PR comment / `$GITHUB_STEP_SUMMARY`, and a pre-encoded `&lt;`/`&gt;`
  could slip past the angle-bracket neutralization. The escaper now escapes the
  backslash before the pipe and `&` before `<`/`>` (fixes CodeQL
  `js/incomplete-sanitization`). The HTML, SVG, and Markdown escapers are now
  consolidated into one audited module so their escape tables can't diverge.

### Fixed

- **`stripe-audit --version` now reports the actual package version.** The
  version constant had lagged one release behind, so 0.2.2 printed `0.2.1` (and
  stamped it into the JSON report's `version` field); it is now single-sourced
  in lockstep with `package.json`.

## [0.2.2] — 2026-07-10

Profile-polish patch release. No functional changes to the audit — same 40
rules, still read-only; it **never writes to Stripe**.

### Added

- **`prepublishOnly` publish gate.** `npm publish` (including `--dry-run`) now
  runs `build && typecheck && test` first, so a red suite blocks a release
  before anything is packed. Day-to-day `npm pack` / `npm install` are
  unaffected.
- **Root `.npmignore` pack guard.** A fallback denylist (secrets, local
  databases, internal tooling, dev sources) that takes over pack-ignore duty
  if the `files` allowlist is ever removed — regression-locked by a new test.
- README hero badges for the GitHub Marketplace Action and npm monthly
  downloads.
- Six more npm keywords (13 total) for registry discoverability.

### Fixed

- **GitHub now detects the license as MIT.** The LICENSE copyright notice is
  a single line again (attribution moved to the README), which restores
  licensee's exact-match MIT detection — the repo renders the MIT chip and
  `license.spdx_id` reads `MIT` instead of `NOASSERTION`.

## [0.2.1] — 2026-07-10

The first **stripe-audit** release published through CI with **npm provenance**.
No functional changes to the audit — same 40 rules, still read-only; it **never
writes to Stripe**.

### Added

- **Provenance attestations.** This version is published from GitHub Actions via
  OIDC (`npm publish --provenance`), so its npm page carries a Sigstore-signed
  provenance attestation that links the published tarball to its public source
  commit and the workflow run that built it. Verify with `npm audit signatures`.
- The release runbook ([`docs/release.md`](docs/release.md)) now documents the
  CI-publish (provenance) path alongside the manual publish path.

## [0.2.0] — 2026-07-08

Deep-audit mode graduates from a no-op to a live feature, growing the catalog to
**40 rules** (35 `base` + 5 `deep`). Still read-only — it **never writes to
Stripe**.

### Added

- **`--deep` mode is now live.** With a deep-scoped restricted key, stripe-audit
  also reads subscriptions, billing meters, event destinations, and coupons, and
  runs **5 additional `deep` rules**: `BILLING_MODE_NOT_MIGRATED`,
  `METER_ERROR_NOT_MONITORED`, `HIGH_PERCENT_COUPON`, `HIGH_AMOUNT_COUPON`, and
  `FOREVER_COUPON_STILL_VALID`. A base-scoped key stays safe — each ungranted deep
  region degrades to a **skipped** rule instead of an error, and the CLI prints
  the exact permissions to add. See [`docs/scopes-reference.md`](docs/scopes-reference.md).
- **The config-file loader is live.** stripe-audit now reads
  `stripe-audit.config.{json,mjs,cjs,js}` from the working directory (or an explicit
  `--config <file>`; `--no-config` skips). The **JSON** form is data-only — settings +
  `ignore` patterns against the published schema, zero third-party code. The
  **executable** forms can also **register plugins**, whose rules run namespaced
  (`key/RULE_ID`) and whose findings are suppressible by that namespaced id. Settings
  merge per key at CLI flag > config file > built-in default; ambiguous discovery
  (more than one candidate) and every malformed/invalid config are refused with a
  plain-language exit 2. See the README's "Extending with config & plugins" and
  [`docs/writing-plugins.md`](docs/writing-plugins.md).
- **Dual ESM + CJS packaging via a conditional `exports` map.** `import`
  resolves the ESM build (`dist/index.mjs` + `.d.mts`) and `require` the CJS
  build (`dist/index.js` + `.d.ts`) under `moduleResolution: node16/nodenext`,
  with legacy `main`/`module`/`types` retained. Known trade-off of any dual
  build: ESM and CJS consumers get **separate module instances**, so
  cross-boundary identity checks (e.g. `instanceof RuleResolutionError` across
  an ESM/CJS seam) fail — import the library through one module system.
- **`--output badge`** — emit an SVG "Stripe Health" score badge for a README or
  dashboard, alongside the existing `console | json | markdown | html` formats.
- **`--report-unused-suppressions`** — advisory flag that lists suppression
  entries (`.stripeauditignore` lines / `--ignore` patterns) which matched no
  finding this run, without ever changing findings, score, or exit code.
- **Published GitHub Action** — `salhakim/stripe-audit@v0` wraps the CLI, posts a
  single sticky pull-request score comment, appends the report to the job summary,
  and exposes `score` / `grade` outputs. See the README's CI section and
  [`examples/github-action.yml`](examples/github-action.yml).

### Changed

- The rule catalog is now **40 rules** (was 35). The census in
  [`COVERAGE.md`](COVERAGE.md) and the per-rule detail in
  [`docs/rules.md`](docs/rules.md) cover the full base + deep set.

### Fixed

- An **empty filter list** — `--severity ,` on the CLI, or an empty
  `severity`/`category` array in a config file — is now refused as a config error
  (exit 2) instead of silently selecting zero rules and grading a run that audited
  nothing as 100/A (#9).

### Notes

- Every rule remains written and validated against Stripe API `2026-06-24.dahlia`.

## [0.1.0] — 2026-06-30

The first release of `stripe-audit` — a read-only CLI that scans a Stripe account
and reports revenue-losing billing misconfigurations as severity-ranked findings.
Think "eslint for your Stripe billing config." It **never writes to Stripe**.

### Added

- **35 read-only rules** across five categories — webhooks, billing / customer
  portal, pricing, tax & account configuration, and security / account health.
  Each finding names the misconfiguration, why it costs money or risk, and the
  one action that fixes it. The full catalog is in
  [`docs/rules.md`](docs/rules.md); the census is in [`COVERAGE.md`](COVERAGE.md).
- **Keyless demo** — `stripe-audit --demo` audits bundled sample data with no key
  and no network, so you can see a graded report before connecting an account.
- **Rule introspection** — `stripe-audit --list-rules` prints every shipped rule
  (id, scope, category, severity) and exits; no key required.
- **Report formats** — `--output console | json | markdown | html` for humans,
  CI gates, PR summaries, or dashboards.
- **Findings filters** — `--severity` and `--category` to scope a run, and
  `--fail-on <level>` to exit non-zero at/above a chosen severity (the CI gate).
- **Suppression** — a gitignore-style `.stripeauditignore` file plus the
  repeatable `--ignore` flag, matched by rule id, `:resource`, or `rule:resource`.
- **Baselines** — `--write-baseline` accepts the current findings as a committed
  baseline and `--baseline` fails only on new regressions.
- **Config** — an optional `stripe-audit.config.{mjs,cjs,js,json}` file, with
  `--no-config` to run the core rules only.
- **Restricted-key model** — runs on a read-only restricted key scoped to just
  six read regions (Account, Webhook Endpoints, Products, Prices, Customer Portal,
  Tax); the security model is documented in [`SECURITY.md`](SECURITY.md).

### Notes

- `--deep` (subscriptions, radar, meters, and event-destination rules) is accepted
  as a no-op in v0.1.0 and ships in v0.2.

## Stripe API compatibility

| stripe-audit | Stripe API version | stripe SDK |
|---|---|---|
| Unreleased | `2026-12-16.endive` | `stripe@^23.4` |
| 0.5.0 | `2026-12-16.endive` | `stripe@^23.4` |
| 0.4.0 | `2026-12-16.endive` | `stripe@^23.4` |
| 0.3.0 | `2026-06-24.dahlia` | `stripe@^22` |
| 0.2.3 | `2026-06-24.dahlia` | `stripe@^22` |
| 0.2.2 | `2026-06-24.dahlia` | `stripe@^22` |
| 0.2.1 | `2026-06-24.dahlia` | `stripe@^22` |
| 0.2.0 | `2026-06-24.dahlia` | `stripe@^22` |
| 0.1.0 | `2026-06-24.dahlia` | `stripe@^22` |

Every rule is written and validated against the pinned Stripe API
version **`2026-12-16.endive`** — the SDK's `LatestApiVersion` literal, exported
from the package as `STRIPE_API_VERSION` and pinned on the Stripe client. When the
audit logic is validated against a newer Stripe API version, that change is
recorded here alongside the release that ships it.

[Unreleased]: https://github.com/salhakim/stripe-audit/compare/v0.5.0...main
[0.5.0]: https://github.com/salhakim/stripe-audit/releases/tag/v0.5.0
[0.4.0]: https://github.com/salhakim/stripe-audit/releases/tag/v0.4.0
[0.3.0]: https://github.com/salhakim/stripe-audit/releases/tag/v0.3.0
[0.2.3]: https://github.com/salhakim/stripe-audit/releases/tag/v0.2.3
[0.2.2]: https://github.com/salhakim/stripe-audit/releases/tag/v0.2.2
[0.2.1]: https://github.com/salhakim/stripe-audit/releases/tag/v0.2.1
[0.2.0]: https://github.com/salhakim/stripe-audit/releases/tag/v0.2.0
[0.1.0]: https://github.com/salhakim/stripe-audit/releases/tag/v0.1.0
