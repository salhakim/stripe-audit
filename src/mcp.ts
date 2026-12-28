/**
 * stripe-audit — MCP server mode (`stripe-audit mcp`).
 *
 * Serves the audit to AI agents over the Model Context Protocol on stdio. Four
 * tools, all read-only:
 *
 * - `audit`        — audit the account behind STRIPE_SECRET_KEY; returns the JSON report.
 * - `audit_demo`   — the same report over bundled sample data (no key, no network).
 * - `list_rules`   — every rule, plus the rules deliberately not built and why.
 * - `explain_rule` — what one rule checks, why it matters, how to fix it and the
 *                   permission it needs.
 *
 * Safety:
 * - The key comes from the server's environment only (STRIPE_SECRET_KEY, set in the
 *   MCP client config). It is never a tool argument, so it never passes through the
 *   model, and it is never echoed: errors go through the same redacting translation
 *   the CLI uses.
 * - Nothing here can write to Stripe: the audit uses the same read-only fetcher as
 *   the CLI, and every tool is annotated `readOnlyHint: true`.
 * - Config is core rules only. A config file can load plugin code, and an MCP server
 *   started from a client's working directory should not execute it implicitly.
 * - stdout carries the protocol. Diagnostics go to stderr.
 */
import { McpServer } from '@modelcontextprotocol/server'
import { serveStdio } from '@modelcontextprotocol/server/stdio'
import { z } from 'zod'
import { CATEGORIES, SEVERITIES, type StripeAccountSnapshot } from './types'
import { AuditResultSchema } from './report/result-schema'
import type { AuditResult } from './report/result'
import { createStripeClient } from './stripe-client'
import { fetchAccountSnapshot } from './fetcher'
import { nothingReadableMessage, translateStripeError } from './errors'
import { VERSION } from './version'

/** What the MCP layer needs from the CLI spine (injected so tests run offline). */
export interface McpDeps {
  /** Run the audit over a snapshot (the CLI's `runAudit`). */
  runAudit: (
    snapshot: StripeAccountSnapshot,
    opts: { deep?: boolean; severity?: string; category?: string },
  ) => AuditResult
  /** The bundled demo snapshot. */
  demoSnapshot: StripeAccountSnapshot
  /** The `--list-rules --output json` registry. */
  ruleList: () => RuleList
  /** Fetch a live snapshot. Defaults to the read-only fetcher. */
  fetchSnapshot?: (key: string, deep: boolean) => Promise<StripeAccountSnapshot>
  /** Environment to read STRIPE_SECRET_KEY from. Defaults to `process.env`. */
  env?: NodeJS.ProcessEnv
}

const ActiveRule = z.object({
  id: z.string(),
  scope: z.enum(['base', 'deep']),
  category: z.string(),
  severity: z.string(),
  name: z.string(),
  requires: z.array(z.string()),
  permissions: z.array(z.string()).describe('Read permissions the key needs for this rule.'),
  what: z.string().optional(),
  why: z.string().optional(),
  fix: z.string().optional(),
  docsUrl: z.string().optional(),
})
const DroppedRule = z.object({
  id: z.string(),
  category: z.string(),
  reason: z.string(),
  decidedIn: z.string(),
  evidence: z.string(),
  revisitCondition: z.string().optional(),
})
const RuleListSchema = z.object({ active: z.array(ActiveRule), dropped: z.array(DroppedRule) })
export type RuleList = z.infer<typeof RuleListSchema>

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true } as const

const AuditInput = z.object({
  deep: z
    .boolean()
    .optional()
    .describe(
      'Also audit subscriptions, meters, coupons and undelivered webhook events. Needs extra read permissions on the key; regions it cannot read are skipped and reported in `denied`.',
    ),
  severity: z
    .array(z.enum(SEVERITIES))
    .optional()
    .describe('Only run rules of these severities. Omit for a full audit.'),
  category: z
    .array(z.enum(CATEGORIES))
    .optional()
    .describe('Only run rules in these categories. Omit for a full audit.'),
})

function errorResult(text: string) {
  return { content: [{ type: 'text' as const, text }], isError: true }
}

async function defaultFetch(key: string, deep: boolean): Promise<StripeAccountSnapshot> {
  return fetchAccountSnapshot(createStripeClient(key), key, { deep })
}

/** Build a fresh MCP server instance (serveStdio calls this once per connection). */
export function createAuditServer(deps: McpDeps): McpServer {
  const env = deps.env ?? process.env
  const fetchSnapshot = deps.fetchSnapshot ?? defaultFetch
  const server = new McpServer({ name: 'stripe-audit', version: VERSION })

  server.registerTool(
    'audit',
    {
      title: 'Audit the Stripe account',
      description:
        "Read-only audit of the Stripe account behind the server's STRIPE_SECRET_KEY. Returns severity-ranked findings, each with the affected resource, why it matters, and the one action that fixes it, plus a 0–100 score. Never writes to Stripe. Check `denied` and `truncated`: if either is non-empty the audit is partial.",
      inputSchema: AuditInput,
      outputSchema: AuditResultSchema,
      annotations: { ...READ_ONLY, openWorldHint: true },
    },
    async ({ deep, severity, category }) => {
      const key = env.STRIPE_SECRET_KEY
      if (!key) {
        return errorResult(
          "STRIPE_SECRET_KEY is not set for the stripe-audit MCP server. Add a read-only restricted key (rk_…) to the server's env in your MCP client config. Use audit_demo to see a sample report without a key.",
        )
      }
      let snapshot: StripeAccountSnapshot
      try {
        snapshot = await fetchSnapshot(key, Boolean(deep))
      } catch (err) {
        return errorResult(translateStripeError(err, key))
      }
      if (snapshot.scopeProbe.length > 0 && snapshot.scopeProbe.every((g) => !g.granted)) {
        return errorResult(nothingReadableMessage(key))
      }
      const report = deps.runAudit(snapshot, {
        deep: Boolean(deep),
        ...(severity ? { severity: severity.join(',') } : {}),
        ...(category ? { category: category.join(',') } : {}),
      })
      return {
        structuredContent: report,
        content: [{ type: 'text' as const, text: JSON.stringify(report) }],
      }
    },
  )

  server.registerTool(
    'audit_demo',
    {
      title: 'Audit bundled sample data',
      description:
        'Run the audit over bundled sample data with known misconfigurations. No key and no network. Use it to see the report shape before auditing a real account.',
      outputSchema: AuditResultSchema,
      annotations: { ...READ_ONLY, openWorldHint: false },
    },
    async () => {
      const report = deps.runAudit(deps.demoSnapshot, {})
      return {
        structuredContent: report,
        content: [{ type: 'text' as const, text: JSON.stringify(report) }],
      }
    },
  )

  server.registerTool(
    'list_rules',
    {
      title: 'List audit rules',
      description:
        'Every rule the audit runs (id, base or deep scope, category, severity), plus rules deliberately not built and why. No key needed.',
      outputSchema: RuleListSchema,
      annotations: { ...READ_ONLY, openWorldHint: false },
    },
    async () => {
      const list = deps.ruleList()
      return {
        structuredContent: list,
        content: [{ type: 'text' as const, text: JSON.stringify(list) }],
      }
    },
  )

  server.registerTool(
    'explain_rule',
    {
      title: 'Explain a rule',
      description:
        'Explain one rule by id (e.g. WEBHOOK_SELECT_ALL): what it checks, why it matters, how to fix it, the read permission it needs and its Stripe docs link; for a rule that is deliberately not built, why not. No key needed.',
      inputSchema: z.object({ ruleId: z.string().describe('Rule id, e.g. WEBHOOK_SELECT_ALL.') }),
      annotations: { ...READ_ONLY, openWorldHint: false },
    },
    async ({ ruleId }) => {
      const id = ruleId.trim().toUpperCase()
      const list = deps.ruleList()
      const active = list.active.find((r) => r.id === id)
      const dropped = list.dropped.find((r) => r.id === id)
      const entry = active
        ? { status: 'active', ...active }
        : dropped
          ? { status: 'dropped', ...dropped }
          : null
      if (!entry) {
        return errorResult(`Unknown rule id '${ruleId}'. Call list_rules for the valid ids.`)
      }
      return { content: [{ type: 'text' as const, text: JSON.stringify(entry, null, 2) }] }
    },
  )

  return server
}

/** Serve the audit over stdio; the process stays up until the client disconnects. */
export function runMcpServer(deps: McpDeps): void {
  serveStdio(() => createAuditServer(deps), {
    onerror: (error) => {
      process.stderr.write(`stripe-audit mcp: ${error.message}\n`)
    },
  })
}
