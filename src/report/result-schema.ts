/**
 * stripe-audit — the JSON report contract.
 *
 * `--output json` emits an {@link AuditResult}. This zod schema is the contract
 * for that output. `schemas/report.schema.json` is generated from it (a test fails
 * when the two drift), so agents and CI scripts can validate a report without
 * reading this source.
 *
 * Compatibility: `schemaVersion` increments only on a breaking change (a field
 * removed, renamed or retyped, or a new required field). New optional fields and
 * new enum values (a new rule id, region or skip reason) are additive and keep the
 * version. Consumers should ignore unknown fields.
 */
import { z } from 'zod'
import { SEVERITIES, CATEGORIES, type RuleScope } from '../types'
import type { AuditResult } from './result'

/** The current report contract version. See the compatibility note above. */
export const REPORT_SCHEMA_VERSION = 1

/** Every region an audit can read, in declaration order. Kept equal to `RuleScope`. */
export const RULE_SCOPES = [
  'account',
  'webhook_endpoints',
  'products',
  'prices',
  'billing_portal',
  'tax',
  'subscriptions',
  'radar',
  'meters',
  'event_destinations',
  'coupons',
  'events',
] as const satisfies readonly RuleScope[]

// Compile-time proof the list above names every RuleScope member.
type MissingScope = Exclude<RuleScope, (typeof RULE_SCOPES)[number]>
const scopesComplete: MissingScope extends never ? true : never = true
void scopesComplete

const Severity = z.enum(SEVERITIES).describe('Finding severity, worst first.')
const Category = z.enum(CATEGORIES).describe('The audit domain a rule belongs to.')
const Scope = z.enum(RULE_SCOPES).describe('A region of the Stripe account the audit reads.')

const FindingSchema = z
  .object({
    ruleId: z.string().describe('Stable rule identifier, e.g. WEBHOOK_SELECT_ALL.'),
    severity: Severity,
    category: Category,
    title: z.string().describe('One-line consequence of the misconfiguration.'),
    affectedResourceId: z
      .string()
      .nullable()
      .describe('Stripe id of the affected object; null for an account-wide finding.'),
    affectedResourceType: z
      .string()
      .describe("Kind of object, e.g. 'price'; 'account' when account-wide."),
    description: z.string().describe('What is wrong and why it costs revenue.'),
    remediation: z.string().describe('The one action that clears the finding.'),
    docsUrl: z.string().describe('Stripe documentation for the fix.'),
    estimatedImpact: z.string().optional().describe('Optional human-readable impact estimate.'),
  })
  .describe('One misconfiguration on one resource.')

const SummarySchema = z
  .object({
    critical: z.number().int().nonnegative(),
    high: z.number().int().nonnegative(),
    medium: z.number().int().nonnegative(),
    low: z.number().int().nonnegative(),
    info: z.number().int().nonnegative(),
    total: z.number().int().nonnegative().describe('Active findings.'),
    rulesRun: z
      .number()
      .int()
      .nonnegative()
      .describe('Rules evaluated (catalog size minus skipped).'),
    rulesPassed: z
      .number()
      .int()
      .nonnegative()
      .describe('Rules that ran and produced no finding, active or suppressed.'),
    score: z
      .number()
      .int()
      .min(0)
      .max(100)
      .describe('0–100; each failing rule deducts its severity weight once.'),
    grade: z.enum(['A', 'B', 'C', 'D', 'F']),
    suppressed: z.number().int().nonnegative().describe('Findings muted by --ignore or config.'),
  })
  .describe('Severity tally and score.')

const SkippedSchema = z
  .object({
    ruleId: z.string(),
    reason: z
      .enum(['requires-deep', 'deep-scope-not-granted', 'scope-not-granted'])
      .describe('Why the rule did not run. A skipped rule is never counted as passed.'),
  })
  .describe('A rule that was not evaluated.')

const FilterSchema = z
  .object({
    severity: z.array(Severity).optional(),
    category: z.array(Category).optional(),
  })
  .describe('Present only when --severity or --category limited the run.')

const BaselineSchema = z
  .object({
    newFindings: z.array(FindingSchema).describe('Findings not in the baseline.'),
    resolvedFindings: z.array(z.string()).describe('Baseline fingerprints that are gone.'),
    scoreDelta: z.number().describe('Score now minus baseline score.'),
    regression: z.boolean().describe('True when there is at least one new finding.'),
  })
  .describe('Present only when --baseline was given.')

/** The `--output json` report. */
export const AuditResultSchema = z
  .object({
    schemaVersion: z.literal(REPORT_SCHEMA_VERSION).describe('Report contract version.'),
    version: z.string().describe('stripe-audit version that produced the report.'),
    stripeApiVersion: z.string().describe('Pinned Stripe API version, e.g. 2026-12-16.endive.'),
    accountMode: z.enum(['test', 'live']),
    auditDate: z.string().describe('ISO-8601 time the report was assembled.'),
    summary: SummarySchema,
    findings: z.array(FindingSchema).describe('Every active finding, one per resource.'),
    skipped: z.array(SkippedSchema),
    truncated: z
      .array(Scope)
      .describe('Regions cut off at the fetch cap. Non-empty means a partial audit.'),
    denied: z
      .array(Scope)
      .optional()
      .describe('Regions the key was refused. Present only when non-empty; means a partial audit.'),
    filter: FilterSchema.optional(),
    baseline: BaselineSchema.optional(),
  })
  .describe('stripe-audit JSON report (--output json).')

// Compile-time proof the schema and the TypeScript type describe the same shape.
type SchemaOutput = z.infer<typeof AuditResultSchema>
const shapeMatches: [SchemaOutput] extends [AuditResult]
  ? [AuditResult] extends [SchemaOutput]
    ? true
    : never
  : never = true
void shapeMatches

/** The JSON Schema (draft-07, the dialect most validators default to) published as `schemas/report.schema.json`. */
export function reportJsonSchema(): Record<string, unknown> {
  return {
    $id: 'https://unpkg.com/stripe-audit/schemas/report.schema.json',
    title: 'stripe-audit report',
    ...z.toJSONSchema(AuditResultSchema, { target: 'draft-7' }),
  }
}
