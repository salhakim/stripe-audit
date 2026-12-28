import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Regression guard for how the workflows handle credentials.
 *
 * The restricted Stripe keys (and the npm token) are the only secrets the
 * workflows consume. Each is an ENVIRONMENT secret behind a main-only
 * deployment-branch rule, exposed to exactly one step. This suite fails the
 * build if a later edit weakens any layer of that posture:
 *
 *   (a) no workflow triggers on `pull_request_target` or `workflow_run` (both run
 *       with repository secrets in reach of untrusted input);
 *   (b) every `secrets.*` reference (other than GITHUB_TOKEN) is on the allowlist
 *       below, in the workflow and environment it belongs to;
 *   (c) a secret is only ever exported through a STEP-level `env:` — never
 *       job/workflow env, `with:` inputs, or inline in a `run:` command;
 *   (d) a secret-bearing workflow triggers only on `schedule` /
 *       `workflow_dispatch`, and the job declares the expected `environment:`;
 *   (e) every checkout in a secret-bearing job sets `persist-credentials: false`.
 *
 * The checker is a small indentation-aware reader of the block-style YAML these
 * workflows use (no YAML dependency). Its own self-tests at the bottom prove each
 * rule actually fires on a planted violation.
 *
 * The weekly smoke workflow is repo-internal and is not exported to the public
 * tree; its expectations skip when the file is absent.
 */

const WORKFLOWS_DIR = join(process.cwd(), '.github', 'workflows')

/** secret name → the only workflow file + environment allowed to consume it. */
const ALLOWED: Record<string, { workflow: string; environment: string }> = {
  STRIPE_AUDIT_SMOKE_KEY: { workflow: 'weekly-smoke.yml', environment: 'smoke' },
  STRIPE_SANDBOX_SEED_KEY: { workflow: 'seed-smoke-sandbox.yml', environment: 'sandbox-seed' },
  STRIPE_AUDIT_RELEASE_KEY: { workflow: 'release.yml', environment: 'release' },
}

const SECRET_TRIGGERS = new Set(['schedule', 'workflow_dispatch'])
const FORBIDDEN_TRIGGERS = ['pull_request_target', 'workflow_run']

interface Line {
  indent: number
  text: string // trimmed, never a full-line comment
}

function parseLines(yaml: string): Line[] {
  return yaml
    .split('\n')
    .map((raw) => ({ indent: raw.search(/\S/), text: raw.trim() }))
    .filter((l) => l.indent !== -1 && !l.text.startsWith('#'))
}

/** Index of the nearest preceding line indented strictly less than `indent`. */
function parentOf(lines: Line[], from: number, indent: number): number {
  for (let i = from - 1; i >= 0; i--) if (lines[i].indent < indent) return i
  return -1
}

/** Trigger names from a top-level `on:` block (block or inline form). */
function triggers(lines: Line[]): string[] {
  const onIdx = lines.findIndex((l) => l.indent === 0 && /^"?on"?:/.test(l.text))
  if (onIdx === -1) return []
  const inline = lines[onIdx].text.replace(/^"?on"?:\s*/, '').replace(/\s+#.*$/, '')
  if (inline)
    return inline
      .replace(/[[\]]/g, '')
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean)
  const out: string[] = []
  for (let i = onIdx + 1; i < lines.length && lines[i].indent > 0; i++) {
    const m = lines[i].indent === 2 && lines[i].text.match(/^([A-Za-z_]+):/)
    if (m) out.push(m[1])
  }
  return out
}

/** Lines [start, end) of the job whose id line is at `jobIdx`. */
function jobBlock(lines: Line[], jobIdx: number): [number, number] {
  let end = jobIdx + 1
  while (end < lines.length && lines[end].indent > lines[jobIdx].indent) end++
  return [jobIdx + 1, end]
}

function jobEnvironment(lines: Line[], jobIdx: number): string | null {
  const [s, e] = jobBlock(lines, jobIdx)
  const keyIndent = lines[jobIdx].indent + 2
  for (let i = s; i < e; i++) {
    if (lines[i].indent !== keyIndent) continue
    const m = lines[i].text.match(/^environment:\s*(.*)$/)
    if (!m) continue
    const scalar = m[1].replace(/\s+#.*$/, '').replace(/^["']|["']$/g, '')
    if (scalar) return scalar
    const name = lines.slice(i + 1, e).find((l) => l.indent > keyIndent && /^name:/.test(l.text))
    return name ? name.text.replace(/^name:\s*/, '').replace(/^["']|["']$/g, '') : null
  }
  return null
}

/** Checkout steps in the job that do NOT set persist-credentials: false. */
function unsafeCheckouts(lines: Line[], jobIdx: number): number[] {
  const [s, e] = jobBlock(lines, jobIdx)
  const bad: number[] = []
  for (let i = s; i < e; i++) {
    if (!/^- uses: actions\/checkout@/.test(lines[i].text)) continue
    let ok = false
    for (let j = i + 1; j < e && lines[j].indent > lines[i].indent; j++) {
      if (/^persist-credentials:\s*false\b/.test(lines[j].text)) ok = true
    }
    if (!ok) bad.push(i)
  }
  return bad
}

/** All posture violations in one workflow file (empty array = compliant). */
export function checkWorkflow(file: string, yaml: string): string[] {
  const lines = parseLines(yaml)
  const out: string[] = []
  const on = triggers(lines)

  for (const t of FORBIDDEN_TRIGGERS) {
    if (on.includes(t)) out.push(`${file}: forbidden trigger \`${t}\``)
  }

  const secretJobs = new Map<number, Set<string>>()
  lines.forEach((line, i) => {
    for (const m of line.text.matchAll(/secrets\.([A-Za-z0-9_]+)/g)) {
      const name = m[1]
      if (name === 'GITHUB_TOKEN') continue
      const allowed = ALLOWED[name]
      if (!allowed) {
        out.push(`${file}: secret \`${name}\` is not on the allowlist`)
        continue
      }
      if (allowed.workflow !== file) {
        out.push(`${file}: secret \`${name}\` belongs to ${allowed.workflow} only`)
      }
      // (c) step-level env: <secret line> → `env:` → `- <step>` → `steps:`
      const envIdx = parentOf(lines, i, line.indent)
      const stepIdx = envIdx === -1 ? -1 : parentOf(lines, envIdx, lines[envIdx].indent)
      const stepsIdx = stepIdx === -1 ? -1 : parentOf(lines, stepIdx, lines[stepIdx].indent)
      const stepLevelEnv =
        envIdx !== -1 &&
        lines[envIdx].text === 'env:' &&
        lines[stepIdx]?.text.startsWith('- ') &&
        lines[stepIdx].indent + 2 === lines[envIdx].indent &&
        lines[stepsIdx]?.text === 'steps:'
      if (!stepLevelEnv) {
        out.push(`${file}: secret \`${name}\` must be exported only via a step-level env:`)
        continue
      }
      const jobIdx = parentOf(lines, stepsIdx, lines[stepsIdx].indent)
      if (!secretJobs.has(jobIdx)) secretJobs.set(jobIdx, new Set())
      secretJobs.get(jobIdx)!.add(name)
    }
  })

  if (secretJobs.size > 0) {
    const extra = on.filter((t) => !SECRET_TRIGGERS.has(t))
    if (extra.length) {
      out.push(
        `${file}: secret-bearing workflow must trigger only on schedule/workflow_dispatch (has: ${extra.join(', ')})`,
      )
    }
  }
  for (const [jobIdx, names] of secretJobs) {
    const job = lines[jobIdx]?.text.replace(/:$/, '') ?? '?'
    const env = jobEnvironment(lines, jobIdx)
    for (const name of names) {
      if (env !== ALLOWED[name].environment) {
        out.push(
          `${file}: job \`${job}\` uses \`${name}\` but declares environment \`${env ?? 'none'}\` (expected \`${ALLOWED[name].environment}\`)`,
        )
      }
    }
    if (unsafeCheckouts(lines, jobIdx).length) {
      out.push(`${file}: job \`${job}\` holds a secret but a checkout keeps persisted credentials`)
    }
  }
  return out
}

const files = existsSync(WORKFLOWS_DIR)
  ? readdirSync(WORKFLOWS_DIR).filter((f) => /\.ya?ml$/.test(f))
  : []

describe('workflow secrets posture — real workflows', () => {
  it('finds the workflows to check', () => {
    expect(files).toContain('release.yml')
  })

  it.each(files)('%s complies with the secrets posture', (file) => {
    expect(checkWorkflow(file, readFileSync(join(WORKFLOWS_DIR, file), 'utf8'))).toEqual([])
  })

  it('release.yml really consumes its key (the posture checks are not vacuous)', () => {
    const yaml = readFileSync(join(WORKFLOWS_DIR, 'release.yml'), 'utf8')
    expect(yaml).toMatch(/secrets\.STRIPE_AUDIT_RELEASE_KEY/)
  })

  it.skipIf(!files.includes('weekly-smoke.yml'))('weekly-smoke.yml really consumes its key', () => {
    const yaml = readFileSync(join(WORKFLOWS_DIR, 'weekly-smoke.yml'), 'utf8')
    expect(yaml).toMatch(/secrets\.STRIPE_AUDIT_SMOKE_KEY/)
  })
})

// ── self-tests: each rule must fire on a planted violation ────────────────────

const GOOD = `name: smoke
on:
  schedule:
    - cron: "0 9 * * 1"
  workflow_dispatch:
jobs:
  smoke:
    runs-on: ubuntu-latest
    environment: smoke
    steps:
      - uses: actions/checkout@0000000000000000000000000000000000000000 # v0
        with:
          persist-credentials: false
      - name: run
        env:
          STRIPE_SECRET_KEY: \${{ secrets.STRIPE_AUDIT_SMOKE_KEY }}
        run: node dist/cli.js
`

describe('workflow secrets posture — checker self-tests', () => {
  it('accepts a compliant workflow', () => {
    expect(checkWorkflow('weekly-smoke.yml', GOOD)).toEqual([])
  })

  it.each([
    [
      'a pull_request_target trigger',
      GOOD.replace('  workflow_dispatch:', '  pull_request_target:'),
      'forbidden trigger',
    ],
    [
      'a workflow_run trigger',
      GOOD.replace('  workflow_dispatch:', '  workflow_run:'),
      'forbidden trigger',
    ],
    [
      'a push trigger on a secret-bearing workflow',
      GOOD.replace('  workflow_dispatch:', '  push:'),
      'must trigger only on',
    ],
    [
      'an unknown secret',
      GOOD.replace('STRIPE_AUDIT_SMOKE_KEY', 'SOME_OTHER_KEY'),
      'not on the allowlist',
    ],
    [
      'a missing environment',
      GOOD.replace('    environment: smoke\n', ''),
      'declares environment `none`',
    ],
    [
      'the wrong environment',
      GOOD.replace('environment: smoke', 'environment: release'),
      'expected `smoke`',
    ],
    [
      'persisted checkout credentials',
      GOOD.replace('          persist-credentials: false\n', ''),
      'keeps persisted credentials',
    ],
    [
      'a job-level env secret',
      GOOD.replace(
        '    environment: smoke\n',
        '    environment: smoke\n    env:\n      K: ${{ secrets.STRIPE_AUDIT_SMOKE_KEY }}\n',
      ),
      'step-level env',
    ],
    [
      'a secret passed through with:',
      GOOD.replace(
        '        env:\n          STRIPE_SECRET_KEY:',
        '        with:\n          STRIPE_SECRET_KEY:',
      ),
      'step-level env',
    ],
    [
      'a secret inline in run:',
      GOOD.replace(
        'run: node dist/cli.js',
        'run: node dist/cli.js --key ${{ secrets.STRIPE_AUDIT_SMOKE_KEY }}',
      ),
      'step-level env',
    ],
  ])('rejects %s', (_label, yaml, expected) => {
    const violations = checkWorkflow('weekly-smoke.yml', yaml)
    expect(violations.join('\n')).toContain(expected)
  })

  it('rejects a secret used outside the workflow it belongs to', () => {
    expect(checkWorkflow('ci.yml', GOOD).join('\n')).toContain('belongs to weekly-smoke.yml only')
  })
})
