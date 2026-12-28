#!/usr/bin/env node
// gen-rule-docs.mjs — render the rule catalog into the files people and agents read.
//
//   docs/rules.md   the section between the `generated:rules` markers
//   llms.txt        the llmstxt.org index of the docs
//   llms-full.txt   every rule's what / why / fix / permission / docs link, in one file
//
// The source is `node dist/cli.js --list-rules --output json`, which carries the
// registry plus src/rules/catalog.ts. Never edit the generated text by hand: edit
// the catalog (or the rule), run `npm run build && npm run docs:rules`, commit.
//
//   node scripts/gen-rule-docs.mjs           write the files
//   node scripts/gen-rule-docs.mjs --check   exit 1 if any file is stale (check:docs runs this)

import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const CLI = join(ROOT, 'dist', 'cli.js')
const RULES_MD = join(ROOT, 'docs', 'rules.md')
const LLMS = join(ROOT, 'llms.txt')
const LLMS_FULL = join(ROOT, 'llms-full.txt')
const START = '<!-- generated:rules:start — do not edit; run `npm run docs:rules` -->'
const END = '<!-- generated:rules:end -->'
const REPO = 'https://github.com/salhakim/stripe-audit/blob/main'
const WIDTH = 82

const check = process.argv.includes('--check')

if (!existsSync(CLI)) {
  console.error('✗ dist/cli.js not found — run `npm run build` first.')
  process.exit(1)
}
const registry = JSON.parse(
  execFileSync(process.execPath, [CLI, '--list-rules', '--output', 'json'], { encoding: 'utf8' }),
)
const version = execFileSync(process.execPath, [CLI, '--version'], { encoding: 'utf8' }).trim()
const active = registry.active
const dropped = registry.dropped

/** Greedy word wrap; the first line carries `first`, the rest are indented by `indent`. */
function wrap(text, first, indent) {
  const lines = []
  let line = first
  for (const word of text.split(/\s+/)) {
    if (line.length + 1 + word.length > WIDTH && line.trim().length > first.trim().length) {
      lines.push(line)
      line = indent + word
    } else {
      line += (line.endsWith(' ') || line === '' ? '' : ' ') + word
    }
  }
  lines.push(line)
  return lines.join('\n')
}

const permissionList = (r) => r.permissions.map((p) => p.replace(/\((\w+)\)/, '(`$1`)')).join(', ')

function mdEntry(r) {
  return [
    `### ${r.id}`,
    `${r.name} · \`${r.severity}\` · \`${r.scope}\``,
    '',
    wrap(r.what, '- **What:**', '  '),
    wrap(r.why, '- **Why it matters:**', '  '),
    wrap(r.fix, '- **How to fix:**', '  '),
    wrap(permissionList(r), '- **Permission:**', '  '),
    `- **Docs:** ${r.docsUrl}`,
  ].join('\n')
}

const BASE_SECTIONS = [
  ['webhooks', 'Webhooks'],
  ['billing', 'Billing & customer portal'],
  ['pricing', 'Pricing'],
  ['configuration', 'Tax & account configuration'],
  ['security', 'Security & account health'],
]

function rulesSection() {
  const out = [
    '## Rules at a glance',
    '',
    '| Rule | Scope | Category | Severity |',
    '|---|---|---|---|',
    ...active.map(
      (r) =>
        `| [\`${r.id}\`](#${r.id.toLowerCase()}) | ${r.scope} | ${r.category} | ${r.severity} |`,
    ),
    '',
    '---',
  ]
  const base = active.filter((r) => r.scope === 'base')
  for (const [category, heading] of BASE_SECTIONS) {
    const rules = base.filter((r) => r.category === category)
    if (rules.length === 0) continue
    out.push('', `## ${heading}`, '', rules.map(mdEntry).join('\n\n'))
  }
  const leftover = base.filter((r) => !BASE_SECTIONS.some(([c]) => c === r.category))
  if (leftover.length > 0)
    throw new Error(`no docs section for categories: ${leftover.map((r) => r.category)}`)
  out.push(
    '',
    '## Deep rules (`--deep`)',
    '',
    wrap(
      "Deep rules read subscriptions, billing meters, coupons or undelivered events, and run only under `npx stripe-audit --deep` with the matching read permissions granted (see the [scopes reference](scopes-reference.md)). In a base run they are listed in the report's skipped section, never counted as passed.",
      '',
      '',
    ),
    '',
    active
      .filter((r) => r.scope === 'deep')
      .map(mdEntry)
      .join('\n\n'),
    '',
    '## Rules deliberately not built',
    '',
    wrap(
      'Considered and dropped. Each has a category, the lever that would change the verdict: `api-gap` means the data is not in the API under any key, so only a Stripe change moves it; `scope-gated` means it is readable but in a region this audit does not fetch; `low-value` means the rule would not earn its place (it duplicates a shipped rule, or its condition cannot occur). `npx stripe-audit --explain <rule-id>` explains these too.',
      '',
      '',
    ),
    '',
    '| Rule | Category | Why not | Evidence |',
    '|---|---|---|---|',
    ...dropped.map((d) => {
      const evidence = /^https?:\/\//.test(d.evidence)
        ? `[link](${d.evidence})`
        : `[${d.evidence}](${d.evidence.replace(/^docs\//, '')})`
      return `| \`${d.id}\` | ${d.category} | ${d.reason.replace(/[\\|]/g, '\\$&')} | ${evidence} |`
    }),
  )
  return out.join('\n')
}

function renderRulesMd(current) {
  const s = current.indexOf(START)
  const e = current.indexOf(END)
  if (s === -1 || e === -1 || e < s)
    throw new Error(`docs/rules.md is missing the ${START} / ${END} markers`)
  return `${current.slice(0, s + START.length)}\n\n${rulesSection()}\n\n${current.slice(e)}`
}

const INTRO = [
  '# stripe-audit',
  '',
  "> Read-only linter for a Stripe account's billing configuration. `npx stripe-audit` reads the account with a read-only restricted key and reports revenue-losing misconfigurations as severity-ranked findings, each with a fix and a link to Stripe's documentation. It never writes to Stripe.",
  '',
  `${version}. ${active.length} rules (${active.filter((r) => r.scope === 'base').length} run on every audit, ${active.filter((r) => r.scope === 'deep').length} only with \`--deep\`).`,
  '',
  '- Try it without a key: `npx stripe-audit --demo` (sample data; exits 1 because the sample account has findings).',
  '- Audit an account: `STRIPE_SECRET_KEY=rk_live_… npx stripe-audit --output json`. stdout is only the report; everything else goes to stderr.',
  '- Exit codes: 0 nothing reached `--fail-on` (default `high`), 1 a finding did, 2 usage or configuration error, 3 the audit could not run.',
  '- Explain a rule: `npx stripe-audit --explain RULE_ID` (add `--output json` for an object).',
  '- MCP server for agents: `npx -y stripe-audit mcp`, with tools `audit`, `audit_demo`, `list_rules` and `explain_rule`. The key comes from the server environment, never a tool argument.',
]

function renderLlms() {
  return [
    ...INTRO,
    '',
    '## Docs',
    '',
    `- [README](${REPO}/README.md): install, restricted-key setup, CI and the GitHub Action`,
    `- [Output and exit codes](${REPO}/docs/output.md): the JSON report, stdout/stderr, how to tell a partial audit`,
    `- [AI agents](${REPO}/docs/agents.md): the MCP server and CLI use from an agent`,
    `- [Rule catalog](${REPO}/docs/rules.md): every rule with what it checks, why, and how to fix it`,
    `- [Permissions](${REPO}/docs/scopes-reference.md): each read permission and the rules that need it`,
    `- [Baseline](${REPO}/docs/baseline.md): accept today's findings and fail only on new ones`,
    `- [Scoring](${REPO}/docs/scoring.md): how the 0–100 score and grade are computed`,
    `- [Plugins](${REPO}/docs/writing-plugins.md): add your own rules`,
    '',
    '## Optional',
    '',
    `- [Every rule in one file](${REPO}/llms-full.txt): the full catalog as plain text`,
    `- [Report JSON Schema](${REPO}/schemas/report.schema.json): the \`--output json\` contract (schemaVersion 1)`,
    '',
  ].join('\n')
}

function renderLlmsFull() {
  const out = [...INTRO, '', '## Rules', '']
  for (const r of active) {
    out.push(
      `### ${r.id}: ${r.name}`,
      '',
      `Severity: ${r.severity}. Category: ${r.category}. Scope: ${r.scope}${r.scope === 'deep' ? ' (runs only with --deep)' : ''}. Needs read access to: ${r.permissions.join(', ')}.`,
      '',
      `What it checks: ${r.what}`,
      '',
      `Why it matters: ${r.why}`,
      '',
      `How to fix: ${r.fix}`,
      '',
      `Stripe docs: ${r.docsUrl}`,
      '',
    )
  }
  out.push(
    '## Rules deliberately not built',
    '',
    'These were considered and dropped. The reason says what would have to change.',
    '',
    ...dropped.map((d) => `- ${d.id} (${d.category}): ${d.reason}. Evidence: ${d.evidence}`),
    '',
  )
  return out.join('\n')
}

const targets = [
  [RULES_MD, renderRulesMd(readFileSync(RULES_MD, 'utf8'))],
  [LLMS, renderLlms()],
  [LLMS_FULL, renderLlmsFull()],
]

const stale = []
for (const [path, content] of targets) {
  const current = existsSync(path) ? readFileSync(path, 'utf8') : null
  if (current === content) continue
  if (check) stale.push(path.slice(ROOT.length + 1))
  else writeFileSync(path, content)
}
if (check && stale.length > 0) {
  console.error(
    `✗ stale generated docs: ${stale.join(', ')} — run \`npm run build && npm run docs:rules\` and commit.`,
  )
  process.exit(1)
}
if (!check) console.log('✓ wrote docs/rules.md (rule sections), llms.txt, llms-full.txt')
