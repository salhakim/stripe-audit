import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { runRules } from '../../src/engine'
import { ALL_RULES } from '../../src/rules/index'
import { DYNAMIC_FIX, RULE_DOCS } from '../../src/rules/catalog'
import { explainRule, findRule } from '../../src/rules/explain'
import type { Finding, StripeAccountSnapshot } from '../../src/types'

/**
 * The catalog is the one owner of each rule's what / why / fix / docs text, and
 * every surface (--explain, --list-rules JSON, MCP, llms-full.txt, docs/rules.md)
 * renders from it. These checks stop it drifting from the findings users see.
 */

const SNAP_DIR = 'test/fixtures/snapshots'
const findings: Finding[] = readdirSync(SNAP_DIR)
  .filter((f) => f.endsWith('.json'))
  .flatMap(
    (f) =>
      runRules(
        JSON.parse(readFileSync(`${SNAP_DIR}/${f}`, 'utf8')) as StripeAccountSnapshot,
        ALL_RULES,
      ).findings,
  )

describe('rule catalog', () => {
  it('has exactly one entry per built-in rule', () => {
    expect(Object.keys(RULE_DOCS).sort()).toEqual(ALL_RULES.map((r) => r.id).sort())
  })

  it.each(Object.entries(RULE_DOCS))(
    '%s: every field is filled and the link is a Stripe page',
    (_id, doc) => {
      for (const field of ['what', 'why', 'fix'] as const)
        expect(doc[field].trim().length, field).toBeGreaterThan(20)
      expect(doc.docsUrl).toMatch(/^https:\/\/(docs|support)\.stripe\.com\//)
    },
  )

  it('every rule fires in at least one fixture, so the checks below cover all of them', () => {
    const fired = new Set(findings.map((f) => f.ruleId))
    expect(ALL_RULES.map((r) => r.id).filter((id) => !fired.has(id))).toEqual([])
  })

  it('each finding prints the catalog fix and docs link', () => {
    const drift: string[] = []
    for (const f of findings) {
      const doc = RULE_DOCS[f.ruleId]
      if (!doc) continue
      if (f.docsUrl !== doc.docsUrl)
        drift.push(`${f.ruleId} docsUrl: ${f.docsUrl} ≠ ${doc.docsUrl}`)
      if (!DYNAMIC_FIX.has(f.ruleId) && f.remediation !== doc.fix) {
        drift.push(`${f.ruleId} fix:\n  finding: ${f.remediation}\n  catalog: ${doc.fix}`)
      }
    }
    expect([...new Set(drift)], 'update src/rules/catalog.ts or the rule so they agree').toEqual([])
  })

  it('explainRule names the permission each region needs', () => {
    const rule = ALL_RULES.find((r) => r.id === 'METER_ERROR_NOT_MONITORED')!
    expect(explainRule(rule)).toMatchObject({
      scope: 'deep',
      permissions: ['Billing Meters (billing_meter_read)', 'Webhook Endpoints (webhook_read)'],
    })
    for (const r of ALL_RULES) expect(explainRule(r).permissions.length, r.id).toBeGreaterThan(0)
  })

  it('findRule is case-insensitive and also finds dropped rules', () => {
    expect(findRule('webhook_select_all', ALL_RULES)?.kind).toBe('active')
    expect(findRule('SMART_RETRIES_DISABLED', ALL_RULES)?.kind).toBe('dropped')
    expect(findRule('NOPE', ALL_RULES)).toBeNull()
  })
})
