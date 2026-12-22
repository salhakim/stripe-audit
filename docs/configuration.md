# Configuration

stripe-audit runs with no configuration. This page covers the optional config
file, suppressing findings you have accepted, per-rule thresholds, and the
settings that tune how it talks to the Stripe API.

## The config file

stripe-audit reads an optional `stripe-audit.config.{json,mjs,cjs,js}` from the
working directory. Use `--config <file>` to point elsewhere, or `--no-config` to
ignore any config and run the core rules only.

- The **JSON** form is data only: settings and ignore patterns. It runs no
  third-party code. A published
  [JSON Schema](../schemas/stripe-audit.config.schema.json) gives your editor
  autocomplete.
- The **executable** forms (`.mjs`, `.cjs`, `.js`) can also register your own
  rules. See [writing plugins](writing-plugins.md). An executable config is your
  own trusted code, like an `eslint` or `prettier` config: see the trust boundary
  in [`SECURITY.md`](../SECURITY.md).
- Both forms accept these settings: `failOn`, `output`, `severity`, `category`,
  `deep`, `baseline`, `ignore`, `maxListItems`, `requestTimeoutMs`,
  `maxNetworkRetries` and `ruleOptions`. A CLI flag overrides the same key in the
  config.
- Discovery fails loudly: more than one `stripe-audit.config.*` in the directory
  is a config error (exit 2) that names the candidates.

```json
{
  "$schema": "./node_modules/stripe-audit/schemas/stripe-audit.config.schema.json",
  "failOn": "high",
  "deep": true,
  "ignore": ["WEBHOOK_TOO_MANY_ENDPOINTS"]
}
```

## Suppressing findings

Silence findings you have accepted with a gitignore-style `.stripeauditignore`
file in the working directory, or with the repeatable `--ignore <pattern>` flag
for one run. A pattern is a rule id, a `:resource` id, or `RULE_ID:resource`:

```gitignore
# .stripeauditignore
WEBHOOK_TOO_MANY_ENDPOINTS            # this rule everywhere
PRICE_ZERO_AMOUNT:price_H9x…          # one rule on one resource
:we_1abc…                             # every finding on one resource
```

Suppressed findings never change the score and never fail the CI gate. Add
`--report-unused-suppressions` to list entries that matched nothing in this run,
so a stale ignore file does not hide coverage.

To accept everything you have today and fail only on new findings, use a
[baseline](baseline.md) instead.

## Rule thresholds

Four rules take a threshold, set by rule id under `ruleOptions`:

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

`npx stripe-audit --explain RULE_ID` describes what each threshold measures.
Plugin rules receive their options the same way, under `pluginKey/RULE_ID`.

## API settings

Three settings tune how the audit calls the Stripe API. Each defaults to the
built-in value. A value out of range fails the config load with exit 2; it is
never silently clamped.

| Key | Default | Range | What it controls |
|---|---|---|---|
| `maxListItems` | `9999` | `1`–`9999` | The most items read from one Stripe list. A region with more is reported in the report's `truncated` field. |
| `requestTimeoutMs` | `30000` | `1`–`600000` | Timeout for one request, in milliseconds. |
| `maxNetworkRetries` | `2` | `0`–`10` | Automatic retries on network errors and 5xx responses. `0` disables them. |

## Related

- [Writing plugins](writing-plugins.md): add your own rules.
- [Baseline](baseline.md): fail CI only on new findings.
- [Rule catalog](rules.md): every rule and its fix.
