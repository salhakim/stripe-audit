# Using stripe-audit from an AI agent

There are two ways for an agent to use stripe-audit. Both are read-only: nothing
here can write to your Stripe account.

- **MCP server.** The agent calls the audit as a tool and gets structured results.
  Best for Claude Code, Claude Desktop, Cursor and other MCP clients.
- **CLI.** The agent runs `npx stripe-audit --output json` in a shell and reads
  stdout. Works anywhere a shell does.

Either way, give it a **restricted key with read-only permissions**
([key setup](../README.md#restricted-read-only-key)), never a secret key.

## MCP server

`stripe-audit mcp` serves four tools over stdio:

| Tool | Needs a key | Returns |
|---|:---:|---|
| `audit` | yes | The [JSON report](./output.md#the-json-report) for your account. Optional `deep`, `severity`, `category`. |
| `audit_demo` | no | The same report over bundled sample data. |
| `list_rules` | no | Every rule, plus rules deliberately not built and why. |
| `explain_rule` | no | One rule by id: what it checks, why it matters, the fix, the permission it needs and a docs link. |

The key is read from the server's `STRIPE_SECRET_KEY` environment variable. It is
never a tool argument, so it never passes through the model, and it is never
printed, even in errors.

**Claude Code:**

```bash
claude mcp add stripe-audit -e STRIPE_SECRET_KEY=rk_live_… -- npx -y stripe-audit mcp
```

**Claude Desktop, Cursor and other clients** (JSON config):

```json
{
  "mcpServers": {
    "stripe-audit": {
      "command": "npx",
      "args": ["-y", "stripe-audit", "mcp"],
      "env": { "STRIPE_SECRET_KEY": "rk_live_…" }
    }
  }
}
```

The client stores that key in its own config file, which is one more reason to use
a read-only restricted key.

Then ask, for example: *"Audit my Stripe billing setup and explain the three most
important fixes."*

The server runs core rules only. It doesn't load a `stripe-audit.config.*` file,
because a config file can load plugin code. Use the CLI when you need config,
plugins, suppressions or baselines.

## CLI

```bash
STRIPE_SECRET_KEY=rk_live_… npx stripe-audit --output json --fail-on none
```

- stdout is the report and nothing else; read it as JSON.
- `--fail-on none` makes a completed audit exit `0`, so the agent reads the report
  instead of treating findings as a failed command. Exit `2` or `3` means the audit
  did not run: read stderr.
- Add `--deep` to include subscriptions, meters, coupons and undelivered webhook events. The key needs the
  extra permissions; regions it can't read are reported in `denied`.
- `npx stripe-audit --list-rules --output json` lists every rule, with what it
  checks, why, the fix, the permission it needs and a docs link, without a key.
- `npx stripe-audit --explain RULE_ID --output json` returns one rule.

## llms.txt

The package ships [`llms.txt`](../llms.txt), an index of these docs, and
[`llms-full.txt`](../llms-full.txt), every rule's text in one file. Both are
generated from the rule registry, so they match the installed version.

## Acting on findings

Each finding names the affected object (`affectedResourceId`), what is wrong
(`description`), and the one action that fixes it (`remediation`), with a Stripe
docs link (`docsUrl`).

stripe-audit never changes your account. If you want an agent to apply fixes, it
needs a separate key with write access and your review of each change. Stripe's
own MCP server (`mcp.stripe.com`) can make those changes.
