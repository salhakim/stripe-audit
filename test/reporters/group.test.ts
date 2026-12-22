import { describe, it, expect } from 'vitest'
import { groupFindings, describeSample, GROUP_SAMPLE_SIZE } from '../../src/report/group'
import type { Finding, Severity } from '../../src/types'

function finding(ruleId: string, id: string | null, severity: Severity = 'low'): Finding {
  return {
    ruleId,
    severity,
    category: 'pricing',
    title: `title for ${id ?? 'account'}`,
    affectedResourceId: id,
    affectedResourceType: id === null ? 'account' : 'price',
    description: `description for ${id ?? 'account'}`,
    remediation: 'fix it',
    docsUrl: 'https://docs.stripe.com/',
  }
}

describe('groupFindings', () => {
  it('keeps a single finding as-is, with its own title', () => {
    const [g] = groupFindings([finding('PRICE_NO_LOOKUP_KEY', 'price_1')])
    expect(g?.count).toBe(1)
    expect(g?.title).toBe('title for price_1')
    expect(describeSample(g!)).toBe('')
  })

  it('collapses one rule across many resources into one entry with a count', () => {
    const many = Array.from({ length: 200 }, (_, i) => finding('PRICE_NO_LOOKUP_KEY', `price_${i}`))
    const groups = groupFindings(many)
    expect(groups).toHaveLength(1)
    const g = groups[0]!
    expect(g.count).toBe(200)
    expect(g.title).toBe('Active recurring price has no lookup key — 200 prices')
    expect(g.sampleResourceIds).toHaveLength(GROUP_SAMPLE_SIZE)
    expect(describeSample(g)).toBe('price_0, price_1, price_2 and 197 more')
    expect(g.findings).toHaveLength(200)
  })

  it('keeps first-seen order of rules and never merges different severities', () => {
    const groups = groupFindings([
      finding('B', 'x'),
      finding('A', 'y'),
      finding('B', 'z'),
      finding('A', null, 'high'),
    ])
    expect(groups.map((g) => `${g.ruleId}:${g.severity}:${g.count}`)).toEqual([
      'B:low:2',
      'A:low:1',
      'A:high:1',
    ])
  })

  it('falls back to the first title for a rule outside the registry (plugins)', () => {
    const [g] = groupFindings([finding('PLUGIN_RULE', 'a'), finding('PLUGIN_RULE', 'b')])
    expect(g?.title).toBe('title for a — 2 prices')
  })
})
