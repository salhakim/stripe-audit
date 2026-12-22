# Output and exit codes

How to consume a `stripe-audit` run from a script, a CI job or an AI agent.

## stdout and stderr

- **stdout** carries the report and nothing else, in the format `--output` selects.
- **stderr** carries everything for humans: banners, key coaching, warnings and
  errors.

So `npx stripe-audit --output json > report.json` always produces valid JSON.

## Exit codes

| Code | Meaning |
|:---:|---|
| `0` | The audit ran and nothing reached `--fail-on` (default `high`). With `--baseline`: no new finding. |
| `1` | The audit ran and a finding reached `--fail-on`. With `--baseline`: a new finding appeared. |
| `2` | Configuration error: no key, a bad flag value, a `--category` filter that matches no rules, a bad config file, or a missing or mismatched baseline. |
| `3` | The audit could not run: Stripe rejected the key, the key could read nothing, or the network failed. |

Use `--fail-on none` to always exit `0` when the audit ran, for example when an
agent only wants the report.

## The JSON report

`--output json` emits one object. Its contract is published as a JSON Schema
(draft-07) at [`schemas/report.schema.json`](../schemas/report.schema.json), also
installed at `node_modules/stripe-audit/schemas/report.schema.json`.

```jsonc
{
  "schemaVersion": 1,
  "version": "0.4.0",                       // stripe-audit version
  "stripeApiVersion": "2026-12-16.endive",
  "accountMode": "live",                    // or "test"
  "auditDate": "2026-12-21T22:00:00.000Z",
  "summary": {
    "critical": 0, "high": 7, "medium": 13, "low": 10, "info": 0,
    "total": 30,          // active findings
    "rulesRun": 36, "rulesPassed": 7,
    "score": 0, "grade": "F",
    "suppressed": 0
  },
  "findings": [
    {
      "ruleId": "WEBHOOK_SELECT_ALL",
      "severity": "medium",
      "category": "webhooks",
      "title": "Webhook endpoint subscribes to all events (*)",
      "affectedResourceId": "we_star",       // null for an account-wide finding
      "affectedResourceType": "webhook_endpoint",
      "description": "…what is wrong and why it matters…",
      "remediation": "…the one action that clears it…",
      "docsUrl": "https://docs.stripe.com/webhooks"
    }
  ],
  "skipped": [{ "ruleId": "SUBSCRIPTIONS_PAST_DUE_ACCUMULATING", "reason": "requires-deep" }],
  "truncated": []
  // "denied":   ["subscriptions"]          only when the key was refused a region
  // "filter":   { "severity": ["high"] }   only with --severity / --category
  // "baseline": { "newFindings": [], … }   only with --baseline
}
```

`findings` lists one entry per affected resource. The console, Markdown and HTML
reports group them by rule; the JSON keeps every one so you can act on each.

### Is the audit complete?

Treat the report as **partial** when any of these is true:

- `denied` is present: the key couldn't read those regions, so their rules were
  skipped.
- `truncated` is non-empty: a region had more objects than the fetch cap.
- `filter` is present: only some rules ran.

A rule in `skipped` did not run. It is never counted as passed.

### Stability

`schemaVersion` changes only on a breaking change: a field removed, renamed or
retyped, or a new required field. New optional fields, rule ids, regions and
skip reasons keep the version, so ignore fields you don't recognise.

From code, the same contract is exported as a zod schema:

```ts
import { AuditResultSchema } from 'stripe-audit'

const report = AuditResultSchema.parse(JSON.parse(stdout))
```

## The rule registry

`stripe-audit --list-rules --output json` prints every rule (`id`, `scope`,
`category`, `severity`) and the rules deliberately not built, with the reason and
a link to the Stripe documentation that shows why. It needs no key.
