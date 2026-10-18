import { describe, it, expect, afterAll } from 'vitest'
import { spawnSync } from 'node:child_process'
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  rmSync,
  existsSync,
  chmodSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * Regression guard for the fail-closed smoke gates in the release and weekly
 * workflows.
 *
 * Both gates run the built CLI with `--fail-on high` against a deliberately
 * broken reference account, so a healthy run MUST exit exactly 1
 * (EXIT_FINDINGS). The original gates treated ANY non-zero exit as "flagged",
 * so an empty key secret (CLI exit 2, config error) or a rejected key (exit 3)
 * went green without auditing anything.
 *
 * Each case extracts the REAL `run:` block from the workflow YAML (so the
 * script under test is the shipped wiring, not a fixture's idea of it) and runs
 * it under bash with a stub `node` on PATH that exits with a chosen code.
 *
 * weekly-smoke.yml is repo-internal and deliberately not exported to the public
 * tree, so its cases skip when the file is absent; release.yml always ships.
 */

const REPO = process.cwd()

const GATES = [
  {
    file: '.github/workflows/release.yml',
    step: 'pre-publish smoke (fail-closed on a broken reference account)',
    secret: 'STRIPE_AUDIT_RELEASE_KEY',
  },
  {
    file: '.github/workflows/weekly-smoke.yml',
    step: 'weekly smoke (fail-closed on the broken reference account)',
    secret: 'STRIPE_AUDIT_SMOKE_KEY',
  },
]

const scratch: string[] = []
function freshDir(prefix: string): string {
  const d = mkdtempSync(join(tmpdir(), prefix))
  scratch.push(d)
  return d
}

afterAll(() => {
  for (const d of scratch) rmSync(d, { recursive: true, force: true })
})

/**
 * Pull the literal-block `run: |` body of the step named `step` out of a
 * workflow file, dedented. A block ends at the first non-blank line indented
 * at or above the `run:` key.
 */
function extractRunBlock(yaml: string, step: string): string {
  const lines = yaml.split('\n')
  const nameIdx = lines.findIndex((l) => l.trim() === `- name: ${step}`)
  if (nameIdx === -1) throw new Error(`step not found: ${step}`)
  const runIdx = lines.findIndex((l, i) => i > nameIdx && /^\s*run: \|\s*$/.test(l))
  if (runIdx === -1) throw new Error(`no run: | block under step: ${step}`)
  const runIndent = lines[runIdx].search(/\S/)
  const body: string[] = []
  for (const line of lines.slice(runIdx + 1)) {
    if (line.trim() !== '' && line.search(/\S/) <= runIndent) break
    body.push(line)
  }
  const indent = Math.min(
    ...body.filter((l) => l.trim() !== '').map((l) => l.search(/\S/)),
  )
  return body.map((l) => l.slice(indent)).join('\n')
}

/** Run a gate's block with a stub `node` that exits `nodeExit`. */
function runGate(block: string, key: string | undefined, nodeExit: number) {
  const dir = freshDir('smoke-gate-')
  const bin = join(dir, 'bin')
  const marker = join(dir, 'node-was-called')
  mkdirSync(bin)
  writeFileSync(
    join(bin, 'node'),
    `#!/bin/sh\ntouch "${marker}"\nexit ${nodeExit}\n`,
  )
  chmodSync(join(bin, 'node'), 0o755)
  const script = join(dir, 'gate.sh')
  writeFileSync(script, block)

  const env: NodeJS.ProcessEnv = {
    PATH: `${bin}:${process.env.PATH ?? ''}`,
    RUNNER_TEMP: dir,
  }
  if (key !== undefined) env.STRIPE_SECRET_KEY = key
  const res = spawnSync('bash', [script], { cwd: dir, env, encoding: 'utf8' })
  return {
    status: res.status,
    out: `${res.stdout}${res.stderr}`,
    nodeCalled: existsSync(marker),
  }
}

const PLACEHOLDER_KEY = 'placeholder-restricted-key'

for (const gate of GATES) {
  const path = join(REPO, gate.file)
  const present = existsSync(path)

  describe.skipIf(!present)(`${gate.file} smoke gate`, () => {
    const block = present ? extractRunBlock(readFileSync(path, 'utf8'), gate.step) : ''

    it('extracts the real run block that invokes the built CLI', () => {
      expect(block).toContain('node dist/cli.js --output json --fail-on high')
    })

    it('passes only when the audit exits 1 (findings at/above --fail-on)', () => {
      const r = runGate(block, PLACEHOLDER_KEY, 1)
      expect(r.status, r.out).toBe(0)
      expect(r.out).toContain('correctly flagged the reference account (exit 1)')
    })

    it('fails when the audit goes green on the broken account (exit 0)', () => {
      const r = runGate(block, PLACEHOLDER_KEY, 0)
      expect(r.status, r.out).toBe(1)
      expect(r.out).toContain('::error::')
      expect(r.out).toContain('detection regressed')
    })

    it.each([
      [2, 'config error'],
      [3, 'transport error'],
    ])('fails when the audit never ran (exit %i, %s)', (code) => {
      const r = runGate(block, PLACEHOLDER_KEY, code)
      expect(r.status, r.out).toBe(1)
      expect(r.out).toContain(`did not complete an audit (exit ${code};`)
      expect(r.out).not.toContain('correctly flagged')
    })

    it.each([
      ['empty', ''],
      ['unset', undefined],
    ])('fails closed before running the CLI when the key is %s', (_label, key) => {
      const r = runGate(block, key, 1)
      expect(r.status, r.out).toBe(1)
      expect(r.out).toContain(`::error::${gate.secret} is empty or unset`)
      expect(r.nodeCalled).toBe(false)
    })
  })
}
