import { describe, it, expect, vi } from 'vitest'
import { runOperatorCommand, OPERATOR_ACTION } from './operator-command'
import {
  replyInputBackfillCommandSpec as spec,
  runReplyInputBackfill,
} from './reply-input-backfill-command'

const ORGANIZATION = 'synthetic-organization'
const PROPERTY = '10000000-0000-4000-8000-000000000001'
const OTHER_PROPERTY = '10000000-0000-4000-8000-000000000002'
const scopeFlags = ['--org', ORGANIZATION, '--property', PROPERTY]

const invoke = async (args: string[], fail = false) => {
  const argv = ['--operator', 'ops@example.invalid', ...args]
  const lines: string[] = []
  const backfill = vi.fn(async () => {
    if (fail) throw new Error('confidential raw SQL parameter')
    return {
      journalHead: 'test',
      ready: true,
      scanned: 1,
      changed: 0,
      skipped: 0,
      failed: 0,
      remaining: true,
    }
  })
  const output = (line: string) => {
    lines.push(line)
  }
  const { exitCode } = await runOperatorCommand(
    spec,
    (ctx, parsed, io) => runReplyInputBackfill(ctx, parsed, io, backfill, argv),
    {
      decide: async () => ({
        allowed: true,
        reason: 'allowed',
        action: OPERATOR_ACTION,
        policyVersion: 'bqc-7.5',
      }),
    },
    argv,
    { out: output, err: output },
  )
  return { exitCode, backfill, lines }
}
describe('one page of reply input maintenance', () => {
  const flags = [
    '--apply',
    '--reason',
    'source upgrade',
    '--ticket',
    'TEST-17',
    '--yes',
    'ops:reply-input-backfill',
  ]
  it('defaults to a bounded report and requires typed, ticketed approval to mutate', async () => {
    const report = await invoke(scopeFlags)
    const scope = { organizationId: ORGANIZATION, propertyId: PROPERTY }
    expect(report.backfill).toHaveBeenCalledExactlyOnceWith({
      ...scope,
      apply: false,
      limit: 100,
    })
    expect(report.lines.join(' ')).not.toContain(ORGANIZATION)
    expect(report.lines.join(' ')).not.toContain(PROPERTY)
    const { exitCode, backfill, lines } = await invoke([
      ...scopeFlags,
      ...flags,
      '--batch-size',
      '2',
    ])
    expect(exitCode).toBe(0)
    expect(backfill).toHaveBeenCalledExactlyOnceWith({ ...scope, apply: true, limit: 2 })
    expect(lines.join(' ')).not.toContain(ORGANIZATION)
    expect(lines.join(' ')).not.toContain(PROPERTY)
    for (const args of [
      flags.slice(0, -2),
      flags.slice(0, 3).concat(flags.slice(5)),
      ['--apply'],
      ['--batch-size', '101'],
      ['override'],
    ]) {
      const denied = await invoke([...scopeFlags, ...args])
      expect(denied.exitCode).toBe(1)
      expect(denied.backfill).not.toHaveBeenCalled()
    }
  })
  it('refuses missing, invalid, and ambiguous scope before performing any work', async () => {
    for (const scope of [
      [],
      ['--org', ORGANIZATION],
      ['--property', PROPERTY],
      ['--org', ORGANIZATION, '--property', 'not-a-uuid'],
      ['--org', ' ', '--property', PROPERTY],
      [...scopeFlags, '--org', 'second-org'],
      [...scopeFlags, '--property', OTHER_PROPERTY],
      [...scopeFlags, '--property', PROPERTY],
    ]) {
      for (const mode of [[], flags]) {
        const denied = await invoke([...scope, ...mode])
        expect(denied.exitCode).toBe(1)
        expect(denied.backfill).not.toHaveBeenCalled()
      }
    }
  })
  it('keeps failures out of operator output', async () => {
    const result = await invoke([...scopeFlags, ...flags], true)
    expect(result.exitCode).toBe(1)
    expect(result.lines.join(' ')).not.toContain('confidential')
  })
})
