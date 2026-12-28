/**
 * The JSON report contract: `schemas/report.schema.json` is generated from the zod
 * schema in `src/report/result-schema.ts`, and every report the CLI can produce
 * validates against it.
 *
 * Regenerate the published file after a deliberate contract change with:
 *   UPDATE_REPORT_SCHEMA=1 npx vitest run test/reporters/report-schema.test.ts
 */
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import Ajv from 'ajv'
import {
  AuditResultSchema,
  REPORT_SCHEMA_VERSION,
  reportJsonSchema,
} from '../../src/report/result-schema'
import { runAudit, runDemoAudit } from '../../src/cli'
import { compareBaseline, writeBaseline } from '../../src/baseline'
import type { StripeAccountSnapshot } from '../../src/types'

const SCHEMA_PATH = join('schemas', 'report.schema.json')
const SNAPSHOT_DIR = join('test', 'fixtures', 'snapshots')

const generated = `${JSON.stringify(reportJsonSchema(), null, 2)}\n`
if (process.env.UPDATE_REPORT_SCHEMA === '1') writeFileSync(SCHEMA_PATH, generated)
const published = JSON.parse(readFileSync(SCHEMA_PATH, 'utf8')) as Record<string, unknown>

const ajv = new Ajv({ schemaId: 'auto' })
const validate = ajv.compile(published)

function expectValid(report: unknown): void {
  const ok = validate(report)
  expect(ok, JSON.stringify(validate.errors, null, 2)).toBe(true)
  expect(AuditResultSchema.safeParse(report).success).toBe(true)
}

function snapshots(): [string, StripeAccountSnapshot][] {
  return readdirSync(SNAPSHOT_DIR)
    .filter((f) => f.endsWith('.json'))
    .map((f) => [
      f,
      JSON.parse(readFileSync(join(SNAPSHOT_DIR, f), 'utf8')) as StripeAccountSnapshot,
    ])
}

describe('schemas/report.schema.json', () => {
  it('matches the zod contract (regenerate with UPDATE_REPORT_SCHEMA=1)', () => {
    expect(readFileSync(SCHEMA_PATH, 'utf8')).toBe(generated)
  })

  it('is a valid draft-07 JSON Schema', () => {
    expect(ajv.validateSchema(published)).toBe(true)
  })

  it('pins schemaVersion', () => {
    const demo = JSON.parse(runDemoAudit('json')) as { schemaVersion: number }
    expect(demo.schemaVersion).toBe(REPORT_SCHEMA_VERSION)
  })
})

describe('every report validates against the published schema', () => {
  it('the demo report', () => {
    expectValid(JSON.parse(runDemoAudit('json')))
  })

  it.each(snapshots())('%s, base and --deep', (_name, snapshot) => {
    expectValid(runAudit(snapshot, { output: 'json' }))
    expectValid(runAudit(snapshot, { output: 'json', deep: true }))
  })

  it('a filtered run (filter block present)', () => {
    const [, snapshot] = snapshots()[0] as [string, StripeAccountSnapshot]
    const report = runAudit(snapshot, { output: 'json', severity: 'critical,high' })
    expect(report.filter).toBeDefined()
    expectValid(report)
  })

  it('a baseline run (baseline block present)', () => {
    const [, snapshot] = snapshots()[0] as [string, StripeAccountSnapshot]
    const first = runAudit(snapshot, { output: 'json' })
    const base = writeBaseline(first)
    const report = { ...first, baseline: compareBaseline(first.findings, base) }
    expectValid(report)
  })

  it('rejects a report missing a required field', () => {
    const report = JSON.parse(runDemoAudit('json')) as Record<string, unknown>
    delete report.summary
    expect(validate(report)).toBe(false)
  })
})
