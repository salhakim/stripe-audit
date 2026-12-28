# stripe-audit

[![npm](https://img.shields.io/npm/v/stripe-audit?color=blue)](https://www.npmjs.com/package/stripe-audit)
[![read-only](https://img.shields.io/badge/writes%20to%20Stripe-never-brightgreen)](#read-only-by-design)
[![Stripe API](https://img.shields.io/badge/tested%20against-2026--12--16.endive-635bff)](./docs/rules.md)

> **eslint for your Stripe billing config.** A read-only CLI that scans your Stripe
> account and reports revenue-losing misconfigurations as severity-ranked findings.

Webhooks that miss failed-payment events, a customer portal that can't update a
card, prices with no tax behavior, Stripe Tax with no registration: each finding
names the object, says why it costs money, and gives the one change that fixes it.
49 rules; stripe-audit **never writes to Stripe**.

![stripe-audit --demo: a graded report of billing findings](assets/demo.svg)

## Try it

No key and no Stripe account needed. The demo audits bundled sample data offline,
and exits `1` because the sample account has findings (the CI gate working):

```bash
npx stripe-audit --demo
```

## Audit your account

Create a read-only [restricted key](#restricted-read-only-key) and run:

```bash
STRIPE_SECRET_KEY=rk_live_… npx stripe-audit
```

### Restricted read-only key

In the Dashboard's [API keys](https://dashboard.stripe.com/apikeys) page, click
**Create secret key**, choose custom permissions, and grant **Read** on these six
permissions and nothing else:

| Permission | What the audit checks with it |
|---|---|
| **Account** | charges enabled, outstanding requirements, branding, statement descriptor |
| **Webhook Endpoints** (`webhook_read`) | webhook endpoints and v2 event destinations |
| **Products** (`product_read`) | products without an active price |
| **Prices** (`plan_read`) | tax behavior, lookup keys, zero amounts, currencies |
| **Customer Portal** (`customer_portal_read`) | cancellation, payment-method updates, invoice history |
| **Tax** (`tax_settings_read`) | Stripe Tax settings and registrations |

`--deep` also reads **Subscriptions** (`subscription_read`), **Billing Meters**
(`billing_meter_read`), **Coupons** (`coupon_read`) and **Events** (`event_read`).
Each one is optional: if the key can't read a
region, its rules are listed as skipped, never as passed.
[docs/scopes-reference.md](docs/scopes-reference.md) maps every permission to its rules.

## Common flags

| Flag | What it does |
|---|---|
| `--demo` | Audit bundled sample data. No key, no network. |
| `--deep` | Also audit subscriptions, meters, coupons and undelivered webhook events. |
| `--output <format>` | `console` (default), `json`, `markdown`, `html` or `badge`. |
| `--fail-on <level>` | Exit `1` on a finding at or above `critical`, `high` (default), `medium` or `low`; `none` never fails. |
| `--write-baseline <file>` · `--baseline <file>` | Accept today's findings, then fail only on new ones. See [baseline](docs/baseline.md). |
| `--ignore <pattern>` | Suppress a rule, a resource, or one rule on one resource. Repeatable. |
| `--explain <rule>` | What a rule checks, why it matters, how to fix it, the permission it needs. No key needed. |
| `--list-rules` | Every rule, and the rules deliberately not built. No key needed. `--help` lists every flag. |

## Output and exit codes

stdout carries only the report, so `--output json > report.json` is always valid
JSON. Diagnostics go to stderr.

| Code | Meaning |
|:---:|---|
| `0` | The audit ran and nothing reached `--fail-on` (with `--baseline`: no new finding). |
| `1` | The audit ran and a finding reached `--fail-on` (with `--baseline`: a new finding). |
| `2` | Configuration error: no key, a bad flag or config file, or a missing baseline. |
| `3` | The audit could not run: the key was rejected or could read nothing, or the network failed. |

The JSON report has a published [schema](schemas/report.schema.json); see
[docs/output.md](docs/output.md). The score starts at 100 and loses points once
per failing rule, by severity; see [docs/scoring.md](docs/scoring.md).

## CI

```yaml
- uses: salhakim/stripe-audit@v0
  with:
    api-key: ${{ secrets.STRIPE_AUDIT_KEY }}
    fail-on: high        # or `baseline: .stripe-audit-baseline.json` to fail only on new findings
```

The Action adds the report to the job summary and keeps one score comment on each
pull request. [docs/ci.md](docs/ci.md) has the full workflow, inputs and outputs,
and plain `npx` recipes for other CI systems.

## Suppressing findings and configuration

Accept a finding with a `.stripeauditignore` file:

```gitignore
WEBHOOK_TOO_MANY_ENDPOINTS            # this rule everywhere
PRICE_ZERO_AMOUNT:price_H9x…          # one rule on one resource
```

An optional `stripe-audit.config.json` sets defaults, rule thresholds and API
timeouts; a `.mjs` config can add your own rules. See
[docs/configuration.md](docs/configuration.md) and
[docs/writing-plugins.md](docs/writing-plugins.md).

## For AI agents

`stripe-audit mcp` is an MCP server with four read-only tools: `audit`,
`audit_demo`, `list_rules` and `explain_rule`. In Claude Code:

```bash
claude mcp add stripe-audit -e STRIPE_SECRET_KEY=rk_live_… -- npx -y stripe-audit mcp
```

The key stays in the server's environment and never passes through the model.
[`llms.txt`](llms.txt) and [`llms-full.txt`](llms-full.txt) describe the tool and
every rule. See [docs/agents.md](docs/agents.md).

## Read-only by design

stripe-audit only ever issues read calls to the Stripe API. It has no code path
that creates, updates or deletes anything, and a test fails the build if one
appears. Give it a read-only restricted key. [`SECURITY.md`](SECURITY.md) has the
security model and how to report a vulnerability.

## Documentation

| Doc | Contents |
|---|---|
| [Rule catalog](docs/rules.md) | Every rule: what it detects, why, the fix, the permission. |
| [Output](docs/output.md) | The JSON report, exit codes, and how to tell a partial audit. |
| [CI](docs/ci.md) · [Baseline](docs/baseline.md) | Gating builds, and failing only on new findings. |
| [Configuration](docs/configuration.md) · [Plugins](docs/writing-plugins.md) | Suppressions, thresholds, API settings, your own rules. |
| [AI agents](docs/agents.md) | The MCP server and CLI use from an agent. |
| [Scoring](docs/scoring.md) · [Permissions](docs/scopes-reference.md) | How the score works; which permission each rule needs. |
| [Changelog](CHANGELOG.md) | What changed in each release. |

## Contributing and license

Bug reports, new rules and doc fixes are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md).
Report security issues privately, as described in [SECURITY.md](SECURITY.md).

[MIT](LICENSE) © Sal Hakim · Atlas Maps ([atlasmaps.app](https://atlasmaps.app)).
stripe-audit is an independent open-source project and is not affiliated with,
endorsed by, or sponsored by Stripe, Inc.
