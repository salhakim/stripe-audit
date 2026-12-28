import { describe, it, expect, afterAll, beforeAll } from 'vitest'
import { execFileSync, spawnSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

/**
 * The Action's audit and render steps, run for real: each case extracts the shipped
 * `run:` blocks from action.yml and runs them under bash, in order, with a stub
 * `npx` that calls the built CLI in demo mode and counts the audits. It pins:
 *
 *   - one audit feeds both the gate (JSON) and the Markdown report;
 *   - a version without --markdown-file still works, through a second audit;
 *   - both routes produce the same Markdown;
 *   - an audit that did not complete leaves a message, not an empty report.
 */
const CLI = resolve('dist/cli.js')
const ACTION = readFileSync('action.yml', 'utf8')

/** The dedented `run: |` body of the step whose `- id:` is `id`. */
function runBlock(id: string): string {
  const lines = ACTION.split('\n')
  const start = lines.findIndex((l) => l.trim() === `- id: ${id}`)
  const run = lines.findIndex((l, i) => i > start && /^\s*run: \|\s*$/.test(l))
  if (start === -1 || run === -1) throw new Error(`no run block for step id ${id}`)
  const runIndent = lines[run].search(/\S/)
  const body: string[] = []
  for (const line of lines.slice(run + 1)) {
    if (line.trim() !== '' && line.search(/\S/) <= runIndent) break
    body.push(line)
  }
  const indent = Math.min(...body.filter((l) => l.trim() !== '').map((l) => l.search(/\S/)))
  return body.map((l) => l.slice(indent)).join('\n')
}

const scratch: string[] = []
afterAll(() => {
  for (const d of scratch) rmSync(d, { recursive: true, force: true })
})
beforeAll(() => {
  if (!existsSync(CLI)) execFileSync('npm', ['run', 'build'], { stdio: 'ignore' })
}, 120_000)

type Version = 'current' | 'old' | 'broken'

/** Run both steps against a stub of the given stripe-audit version. */
function runAction(version: Version) {
  const dir = mkdtempSync(join(tmpdir(), 'action-render-'))
  scratch.push(dir)
  const bin = join(dir, 'bin')
  mkdirSync(bin)
  // $1 is `stripe-audit@<version>`. `old` has no --markdown-file, in its help or as
  // a flag; `broken` fails every audit the way a rejected key does (exit 3).
  writeFileSync(
    join(bin, 'npx'),
    `#!/bin/bash
shift
if [ "$1" = "--help" ]; then
  if [ "${version}" = "old" ]; then echo "--output <format>"; else exec node "${CLI}" --help; fi
  exit 0
fi
echo "$*" >> "${dir}/audits"
if [ "${version}" = "broken" ]; then exit 3; fi
if [ "${version}" = "old" ] && [[ "$*" == *--markdown-file* ]]; then exit 1; fi
exec node "${CLI}" --demo --no-config "$@"
`,
  )
  chmodSync(join(bin, 'npx'), 0o755)

  const file = (name: string) => join(dir, name)
  const step = (id: string, extra: Record<string, string>) => {
    writeFileSync(file(`${id}.sh`), runBlock(id))
    writeFileSync(file(`${id}.out`), '')
    const res = spawnSync('bash', [file(`${id}.sh`)], {
      cwd: dir,
      encoding: 'utf8',
      env: {
        PATH: `${bin}:${process.env.PATH ?? ''}`,
        RUNNER_TEMP: dir,
        GITHUB_OUTPUT: file(`${id}.out`),
        GITHUB_STEP_SUMMARY: file('summary'),
        INPUT_FAIL_ON: 'high',
        INPUT_BASELINE: '',
        INPUT_DEEP: 'false',
        INPUT_VERSION: 'x',
        ...extra,
      },
    })
    expect(res.status, res.stderr).toBe(0)
    return Object.fromEntries(
      readFileSync(file(`${id}.out`), 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((l) => l.split('=') as [string, string]),
    )
  }
  const out = step('audit', {})
  step('render', { ONE_RUN: out.one_run, AUDIT_EXIT: out.audit_exit })
  return {
    out,
    audits: readFileSync(file('audits'), 'utf8').trim().split('\n').length,
    markdown: readFileSync(file('stripe-audit.md'), 'utf8'),
    summary: readFileSync(file('summary'), 'utf8'),
  }
}

describe('action.yml — audit + render steps', () => {
  it('a current version audits once and matches the two-audit output', { timeout: 60_000 }, () => {
    const current = runAction('current')
    const old = runAction('old')
    expect(current.audits).toBe(1)
    expect(old.audits).toBe(2)
    // The gate and the score come from the JSON report either way.
    for (const r of [current, old]) {
      expect(r.out.audit_exit).toBe('1')
      expect(r.out.score).toMatch(/^\d+$/)
      expect(r.summary).toBe(r.markdown)
    }
    expect(current.markdown.length).toBeGreaterThan(500)
    // The generation time is the only thing allowed to differ between two audits.
    const stable = (md: string) => md.replace(/\d{4}-\d{2}-\d{2}T[\d:.]+Z/g, '<time>')
    expect(stable(current.markdown)).toBe(stable(old.markdown))
  })

  it('an audit that did not complete says so instead of leaving an empty report', () => {
    const r = runAction('broken')
    expect(r.out.audit_exit).toBe('3')
    expect(r.audits).toBe(1)
    expect(r.markdown).toContain('stripe-audit did not complete** (exit 3)')
    expect(r.summary).toBe(r.markdown)
  })
})

describe('--markdown-file', () => {
  it('a path that cannot be written is a config error (exit 2) with no report on stdout', () => {
    const res = spawnSync(
      process.execPath,
      [CLI, '--demo', '--no-config', '--output', 'json', '--markdown-file', '/no/such/dir/r.md'],
      { encoding: 'utf8' },
    )
    expect(res.status).toBe(2)
    expect(res.stdout).toBe('')
    expect(res.stderr).toContain('could not write the Markdown report to /no/such/dir/r.md')
  })
})
