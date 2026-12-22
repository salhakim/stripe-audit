/**
 * stripe-audit — group active findings by rule for the human-facing reports.
 *
 * One misconfiguration pattern often hits many resources: an account with 200
 * prices and no lookup keys produces 200 `PRICE_NO_LOOKUP_KEY` findings. Listing
 * all 200 buries the other problems, so the console, Markdown and HTML reports
 * show one entry per rule with a count and a few sample resource ids.
 *
 * The JSON report keeps every finding: agents, `--ignore RULE_ID:resource` and
 * baselines all need per-resource detail. Grouping is presentation only, and the
 * score is computed per rule separately (see `scoreFindings`).
 */
import type { Finding, Severity } from '../types'
import { RULE_MAP } from '../rules'

/** How many affected resource ids a grouped entry names before "and N more". */
export const GROUP_SAMPLE_SIZE = 3

/** All active findings one rule emitted, presented as a single entry. */
export interface FindingGroup {
  ruleId: string
  severity: Severity
  /** The finding's own title for a single finding; the rule name plus a count otherwise. */
  title: string
  remediation: string
  docsUrl: string
  /** Number of findings in the group (≥ 1). */
  count: number
  /** Up to {@link GROUP_SAMPLE_SIZE} affected resource ids, in report order. */
  sampleResourceIds: string[]
  /** The grouped findings, in report order. */
  findings: Finding[]
}

/** "price" → "prices"; account-wide or unknown types read as "resources". */
function pluralType(type: string, count: number): string {
  const noun = type === '' || type === 'account' ? 'resource' : type.replace(/_/g, ' ')
  if (count === 1) return noun
  return noun.endsWith('s') ? noun : `${noun}s`
}

/**
 * Group findings by rule id, preserving first-seen order of rules and of findings
 * within a rule. A rule id and severity together form the key, so a synthetic
 * finding with a different severity (e.g. a rule-error notice) never merges into
 * the rule's real findings.
 */
export function groupFindings(findings: readonly Finding[]): FindingGroup[] {
  const groups = new Map<string, Finding[]>()
  for (const finding of findings) {
    const key = `${finding.ruleId}\u0000${finding.severity}`
    const list = groups.get(key)
    if (list) list.push(finding)
    else groups.set(key, [finding])
  }
  return [...groups.values()].map((list) => {
    const first = list[0] as Finding
    const count = list.length
    const ruleName = RULE_MAP.get(first.ruleId)?.name
    const title =
      count === 1
        ? first.title
        : `${ruleName ?? first.title} — ${count} ${pluralType(first.affectedResourceType, count)}`
    return {
      ruleId: first.ruleId,
      severity: first.severity,
      title,
      remediation: first.remediation,
      docsUrl: first.docsUrl,
      count,
      sampleResourceIds: list
        .map((f) => f.affectedResourceId)
        .filter((id): id is string => id !== null)
        .slice(0, GROUP_SAMPLE_SIZE),
      findings: list,
    }
  })
}

/** "price_1, price_2, price_3 and 197 more" — empty when the group names no resource. */
export function describeSample(group: FindingGroup): string {
  if (group.count === 1 || group.sampleResourceIds.length === 0) return ''
  const rest = group.count - group.sampleResourceIds.length
  const named = group.sampleResourceIds.join(', ')
  return rest > 0 ? `${named} and ${rest} more` : named
}
