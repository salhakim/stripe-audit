/**
 * `stripe-audit mcp` end to end: spawn the BUILT binary, speak JSON-RPC over stdio
 * the way an MCP client does, and check the contract an agent relies on — four
 * read-only tools, structured reports that match the published schema, and a key
 * that never leaves the server.
 *
 * Runs against dist/cli.js (like test/cli/parse.test.ts), so build first.
 */
import { describe, it, expect, afterEach } from 'vitest'
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { AuditResultSchema } from '../../src/report/result-schema'

const BIN = 'dist/cli.js'

interface Rpc {
  call: (method: string, params?: unknown) => Promise<Record<string, unknown>>
  stderr: () => string
  stdoutNoise: () => string[]
  proc: ChildProcessWithoutNullStreams
}

const running: ChildProcessWithoutNullStreams[] = []
afterEach(() => {
  for (const p of running.splice(0)) p.kill()
})

/** Start the server with a clean env (no inherited key) plus `extra`, and initialize. */
async function start(extra: NodeJS.ProcessEnv = {}): Promise<Rpc> {
  const env: NodeJS.ProcessEnv = { ...process.env, ...extra }
  if (!('STRIPE_SECRET_KEY' in extra)) delete env.STRIPE_SECRET_KEY
  delete env.CLAUDECODE
  delete env.CLAUDE_CODE_CHILD_SESSION
  const proc = spawn('node', [BIN, 'mcp'], { env })
  running.push(proc)
  let buf = ''
  let err = ''
  const noise: string[] = []
  let id = 0
  const pending = new Map<number, (m: Record<string, unknown>) => void>()
  proc.stderr.on('data', (d: Buffer) => (err += d.toString()))
  proc.stdout.on('data', (d: Buffer) => {
    buf += d.toString()
    let i: number
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i)
      buf = buf.slice(i + 1)
      if (line.trim() === '') continue
      try {
        const msg = JSON.parse(line) as Record<string, unknown>
        pending.get(msg.id as number)?.(msg)
      } catch {
        noise.push(line) // anything on stdout that is not JSON-RPC corrupts the protocol
      }
    }
  })
  const call = (method: string, params: unknown = {}) =>
    new Promise<Record<string, unknown>>((resolve) => {
      const n = ++id
      pending.set(n, resolve)
      proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: n, method, params }) + '\n')
    })
  await call('initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'test', version: '0' },
  })
  proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n')
  return { call, stderr: () => err, stdoutNoise: () => noise, proc }
}

interface ToolResult {
  isError?: boolean
  structuredContent?: unknown
  content?: { type: string; text: string }[]
}

async function tool(rpc: Rpc, name: string, args: unknown = {}): Promise<ToolResult> {
  const r = await rpc.call('tools/call', { name, arguments: args })
  return r.result as ToolResult
}

describe('stripe-audit mcp', () => {
  it('lists four tools, every one annotated read-only', async () => {
    const rpc = await start()
    const r = await rpc.call('tools/list')
    const tools = (r.result as { tools: { name: string; annotations: Record<string, boolean> }[] })
      .tools
    expect(tools.map((t) => t.name).sort()).toEqual([
      'audit',
      'audit_demo',
      'explain_rule',
      'list_rules',
    ])
    for (const t of tools) {
      expect(t.annotations.readOnlyHint, t.name).toBe(true)
      expect(t.annotations.destructiveHint, t.name).toBe(false)
    }
    expect(rpc.stdoutNoise()).toEqual([])
  })

  it('audit_demo returns a report that matches the published contract', async () => {
    const rpc = await start()
    const r = await tool(rpc, 'audit_demo')
    expect(r.isError).toBeFalsy()
    expect(AuditResultSchema.safeParse(r.structuredContent).success).toBe(true)
  })

  it('list_rules and explain_rule work without a key', async () => {
    const rpc = await start()
    const list = (await tool(rpc, 'list_rules')).structuredContent as { active: { id: string }[] }
    expect(list.active.length).toBeGreaterThan(30)
    const known = await tool(rpc, 'explain_rule', { ruleId: 'webhook_select_all' })
    expect(known.isError).toBeFalsy()
    const explained = JSON.parse(known.content?.[0]?.text ?? '{}') as Record<string, unknown>
    expect(explained).toMatchObject({
      status: 'active',
      id: 'WEBHOOK_SELECT_ALL',
      permissions: ['Webhook Endpoints (webhook_read)'],
    })
    for (const field of ['what', 'why', 'fix', 'docsUrl'])
      expect(explained[field], field).toEqual(expect.any(String))
    const dropped = await tool(rpc, 'explain_rule', { ruleId: 'SMART_RETRIES_DISABLED' })
    expect(JSON.parse(dropped.content?.[0]?.text ?? '{}')).toMatchObject({
      status: 'dropped',
      category: 'api-gap',
    })
    const unknown = await tool(rpc, 'explain_rule', { ruleId: 'NOT_A_RULE' })
    expect(unknown.isError).toBe(true)
  })

  it('audit without STRIPE_SECRET_KEY is a readable tool error, not a crash', async () => {
    const rpc = await start()
    const r = await tool(rpc, 'audit')
    expect(r.isError).toBe(true)
    expect(r.content?.[0]?.text).toMatch(/STRIPE_SECRET_KEY is not set/)
  })

  it('never echoes the key, even when the audit fails', async () => {
    // Assembled so no complete key-shaped literal lands in this shipped source file.
    const key = 'rk_' + 'test_' + 'K'.repeat(30)
    const rpc = await start({
      STRIPE_SECRET_KEY: key,
      STRIPE_AUDIT_TEST_BASE_URL: 'http://127.0.0.1:1',
    })
    const r = await tool(rpc, 'audit')
    expect(r.isError).toBe(true)
    const everything = JSON.stringify(r) + rpc.stderr() + rpc.stdoutNoise().join('\n')
    expect(everything).not.toContain(key)
    expect(everything).not.toContain('K'.repeat(30))
  })

  it('rejects an invalid argument before running', async () => {
    const rpc = await start()
    const r = await tool(rpc, 'audit', { severity: ['catastrophic'] })
    expect(r.isError).toBe(true)
  })
})
