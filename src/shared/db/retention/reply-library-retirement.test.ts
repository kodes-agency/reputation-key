import { describe, expect, it, vi } from 'vitest'
import { PgDialect } from 'drizzle-orm/pg-core'
import type { SQL } from 'drizzle-orm'
import type { Tx } from '#/shared/outbox/commit'
import type {
  ReplyLibraryRetirementResult,
  ReplyLibraryRetirementScope,
} from '#/shared/db/reply-scope-effects'
import type { ReplyLibraryRetirementApproval } from './reply-library-retirement-approval'
import {
  runReplyLibraryRetirement,
  type ReplyLibraryRetirementEvidence,
  type ReplyLibraryRetirementTransactions,
} from './reply-library-retirement'

// Every value here is synthetic. No real release, decision or owner is named.
const APPROVED: ReplyLibraryRetirementApproval = {
  operation: 'reply_library.retire_legacy_links',
  version: 1,
  targetEnvironment: 'synthetic-env',
  journalHead: '0174_synthetic_head',
  releaseRef: 'synthetic-release-1',
  decisionRef: 'synthetic-decision-1',
  trialRef: 'synthetic-trial-1',
  backupVerificationRef: 'synthetic-backup-1',
  isolatedRestoreRef: 'synthetic-restore-1',
  replayCheckRef: 'synthetic-replay-1',
  writerDrainRef: 'synthetic-drain-1',
  scope: { kind: 'all' },
  limits: { pageSize: 2, maxPages: 3 },
}

const NOW = new Date('2026-12-16T03:00:00.000Z')
const dialect = new PgDialect()
const text = (query: SQL) => dialect.sqlToQuery(query).sql

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

function candidate(n: number) {
  return {
    organization_id: 'org-a',
    property_id: uuid(1000),
    review_id: uuid(2000 + n),
    reply_id: uuid(3000 + n),
    state_revision: String(n + 1),
    publication_cycle: '0',
  }
}

const ZERO = {
  remaining: 0,
  malformed: 0,
  held: 0,
  orphaned: 0,
  active_dependencies: 0,
  voice_only: 0,
}

type Harness = ReturnType<typeof harness>

function harness(
  options: {
    pages?: ReadonlyArray<ReadonlyArray<Record<string, unknown>>>
    inspection?: Record<string, unknown>
    results?: (scope: ReplyLibraryRetirementScope) => unknown
    revalidate?: () => Promise<boolean>
    pageError?: Error
  } = {},
) {
  const pages = [...(options.pages ?? [[]])]
  const statements: string[] = []
  const log: string[] = []
  let openTx = 0
  const tx = {
    execute: vi.fn(async (query: SQL) => {
      const statement = text(query)
      statements.push(statement)
      if (statement.includes('voice_only')) return { rows: [options.inspection ?? ZERO] }
      if (options.pageError) throw options.pageError
      return { rows: pages.shift() ?? [] }
    }),
  } as unknown as Tx
  const transaction = vi.fn(async <T>(work: (tx: Tx) => Promise<T>): Promise<T> => {
    openTx += 1
    log.push('begin')
    try {
      const value = await work(tx)
      log.push('commit')
      return value
    } catch (err) {
      log.push('rollback')
      throw err
    } finally {
      openTx -= 1
    }
  })
  const transactions = {
    transaction:
      transaction as unknown as ReplyLibraryRetirementTransactions['transaction'],
  }
  const revalidate = vi.fn(options.revalidate ?? (async () => true))
  const retireLegacyLibraryLinks = vi.fn(
    async (
      _tx: Tx,
      scope: ReplyLibraryRetirementScope,
    ): Promise<ReplyLibraryRetirementResult> => {
      expect(openTx).toBe(1)
      log.push(`retire ${scope.replyId}`)
      return (options.results?.(scope) ?? 'changed') as ReplyLibraryRetirementResult
    },
  )
  const evidence: ReplyLibraryRetirementEvidence = {
    open: vi.fn(async () => {
      log.push('open')
      return 'run-1'
    }),
    close: vi.fn(async () => {
      log.push('close')
    }),
  }
  return {
    deps: {
      approved: APPROVED,
      binding: APPROVED,
      admission: {
        trigger: 'scheduled' as const,
        environment: 'synthetic-env',
        journalHead: '0174_synthetic_head',
        revalidate,
      },
      effects: { retireLegacyLibraryLinks },
      evidence,
      transactions,
      clock: () => NOW,
    },
    statements,
    log,
    revalidate,
    retireLegacyLibraryLinks,
    evidence,
    transaction,
  }
}

const closed = (h: Harness) => vi.mocked(h.evidence.close).mock.calls.at(-1)?.[1]

describe('reply library retirement pass', () => {
  it('opens labelled evidence, then refuses without a transaction or writer call when unapproved', async () => {
    const h = harness({ pages: [[candidate(1)]] })
    const result = await runReplyLibraryRetirement({ ...h.deps, approved: null })
    expect(result).toMatchObject({
      outcome: 'refused',
      code: 'retirement_unapproved',
      subject: 'reply_library.legacy_links_retired:scheduled',
      changed: 0,
    })
    expect(h.evidence.open).toHaveBeenCalledWith(
      'reply_library.legacy_links_retired:scheduled',
      100,
      NOW,
    )
    expect(closed(h)).toMatchObject({
      outcome: 'failed',
      errorCode: 'retirement_unapproved',
      rowsRedacted: 0,
    })
    expect(h.transaction).not.toHaveBeenCalled()
    expect(h.retireLegacyLibraryLinks).not.toHaveBeenCalled()
  })

  it('records a refused operator enqueue under its own subject', async () => {
    const h = harness()
    const result = await runReplyLibraryRetirement({
      ...h.deps,
      admission: { trigger: 'operator' },
    })
    expect(result).toMatchObject({
      outcome: 'refused',
      code: 'retirement_unadmitted',
      subject: 'reply_library.legacy_links_retired:operator',
    })
    expect(h.retireLegacyLibraryLinks).not.toHaveBeenCalled()
  })

  it('refuses a substituted reference or a missing writer before the first row', async () => {
    for (const patch of [
      { binding: { ...APPROVED, replayCheckRef: 'synthetic-replay-2' } },
      { binding: undefined },
      { effects: undefined },
      { effects: { retireLegacyLibraryLinks: undefined } },
    ]) {
      const h = harness({ pages: [[candidate(1)]] })
      const result = await runReplyLibraryRetirement({ ...h.deps, ...patch })
      expect(result.outcome).toBe('refused')
      expect(h.transaction).not.toHaveBeenCalled()
      expect(h.retireLegacyLibraryLinks).not.toHaveBeenCalled()
    }
  })

  it('throws before any read or write when evidence or transactions are missing', async () => {
    const h = harness({ pages: [[candidate(1)]] })
    await expect(
      runReplyLibraryRetirement({ ...h.deps, evidence: undefined as never }),
    ).rejects.toThrow(/evidence/)
    await expect(
      runReplyLibraryRetirement({ ...h.deps, transactions: undefined as never }),
    ).rejects.toThrow(/transactions/)
    expect(h.retireLegacyLibraryLinks).not.toHaveBeenCalled()
    expect(h.evidence.open).not.toHaveBeenCalled()
  })

  it('fails closed when the evidence run cannot be opened', async () => {
    const h = harness({ pages: [[candidate(1)]] })
    vi.mocked(h.evidence.open).mockRejectedValueOnce(new Error('evidence down'))
    await expect(runReplyLibraryRetirement(h.deps)).rejects.toThrow(/evidence down/)
    expect(h.transaction).not.toHaveBeenCalled()
  })

  it('retires each candidate in its own revalidated transaction and certifies on an independent zero', async () => {
    const h = harness({ pages: [[candidate(1), candidate(2)], [candidate(3)]] })
    const result = await runReplyLibraryRetirement(h.deps)
    expect(result).toMatchObject({
      outcome: 'certified',
      code: null,
      pages: 2,
      visited: 3,
      changed: 3,
      capped: false,
      residual: { remaining: 0 },
    })
    expect(h.retireLegacyLibraryLinks.mock.calls.map(([, scope]) => scope)).toEqual([
      {
        organizationId: 'org-a',
        propertyId: uuid(1000),
        reviewId: uuid(2001),
        replyId: uuid(3001),
        stateRevision: 2,
        publicationCycle: 0,
      },
      expect.objectContaining({ replyId: uuid(3002), stateRevision: 3 }),
      expect.objectContaining({ replyId: uuid(3003), stateRevision: 4 }),
    ])
    // Two page reads, three writes and the independent count: one guard each.
    expect(h.revalidate).toHaveBeenCalledTimes(6)
    expect(h.log[0]).toBe('open')
    expect(h.log.at(-1)).toBe('close')
    expect(closed(h)).toEqual({
      finishedAt: NOW,
      batches: 2,
      rowsDeleted: 0,
      rowsRedacted: 3,
      outcome: 'completed',
    })
    // The second page resumes after the last visited key.
    const pageReads = h.statements.filter((s) => s.includes('ORDER BY'))
    expect(pageReads[1]).toMatch(/> \(\$1, \$2::uuid, \$3::uuid, \$4::uuid\)/)
  })

  it('certifies a legitimately empty primary', async () => {
    const h = harness({ pages: [[]] })
    const result = await runReplyLibraryRetirement(h.deps)
    expect(result).toMatchObject({ outcome: 'certified', pages: 0, visited: 0 })
    expect(h.retireLegacyLibraryLinks).not.toHaveBeenCalled()
  })

  it('counts already-clear rows without retirement credit', async () => {
    const h = harness({ pages: [[candidate(1)]], results: () => 'already_clear' })
    const result = await runReplyLibraryRetirement(h.deps)
    expect(result).toMatchObject({ outcome: 'certified', changed: 0, alreadyClear: 1 })
    expect(closed(h)).toMatchObject({ rowsRedacted: 0 })
  })

  it('keeps going past blocked, held and stale scopes and reports them unresolved', async () => {
    const outcomes: Record<string, ReplyLibraryRetirementResult> = {
      [uuid(3001)]: 'blocked',
      [uuid(3002)]: 'held',
      [uuid(3003)]: 'stale',
      [uuid(3004)]: 'changed',
    }
    const h = harness({
      pages: [[candidate(1), candidate(2)], [candidate(3), candidate(4)], []],
      results: (scope) => outcomes[scope.replyId],
      inspection: { ...ZERO, remaining: 3, held: 1 },
    })
    const result = await runReplyLibraryRetirement(h.deps)
    expect(result).toMatchObject({
      outcome: 'failed',
      code: 'retirement_unresolved',
      blocked: 1,
      held: 1,
      stale: 1,
      changed: 1,
    })
    expect(closed(h)).toMatchObject({
      outcome: 'failed',
      errorCode: 'retirement_unresolved',
    })
  })

  it('rolls back an unexpected writer result or error, keeps going, and never certifies', async () => {
    const h = harness({
      pages: [[candidate(1), candidate(2)], [candidate(3)]],
      results: (scope) => {
        if (scope.replyId === uuid(3001)) return 'deleted'
        if (scope.replyId === uuid(3002)) throw new Error('writer error')
        return 'changed'
      },
    })
    const result = await runReplyLibraryRetirement(h.deps)
    expect(result).toMatchObject({
      outcome: 'failed',
      code: 'retirement_writer_error',
      errors: 2,
      changed: 1,
    })
    expect(h.log.filter((entry) => entry === 'rollback')).toHaveLength(2)
    expect(h.retireLegacyLibraryLinks).toHaveBeenCalledTimes(3)
  })

  it('stops at once when the admission no longer holds, with no further writer call', async () => {
    let checks = 0
    const h = harness({
      pages: [[candidate(1), candidate(2)], [candidate(3)]],
      revalidate: async () => {
        checks += 1
        return checks <= 2
      },
    })
    const result = await runReplyLibraryRetirement(h.deps)
    expect(result).toMatchObject({
      outcome: 'failed',
      code: 'retirement_admission_lost',
      changed: 1,
      residual: null,
    })
    expect(h.retireLegacyLibraryLinks).toHaveBeenCalledTimes(1)
    expect(h.log).toContain('rollback')
    expect(closed(h)).toMatchObject({ errorCode: 'retirement_admission_lost' })
  })

  it('treats a guard that throws as a lost admission', async () => {
    const h = harness({
      pages: [[candidate(1)]],
      revalidate: async () => {
        throw new Error('recovery authority unavailable')
      },
    })
    const result = await runReplyLibraryRetirement(h.deps)
    expect(result).toMatchObject({ outcome: 'failed', code: 'retirement_admission_lost' })
    expect(h.retireLegacyLibraryLinks).not.toHaveBeenCalled()
  })

  it('reports a capped run as failed even when everything visited changed', async () => {
    const h = harness({
      pages: [
        [candidate(1), candidate(2)],
        [candidate(3), candidate(4)],
        [candidate(5), candidate(6)],
        [candidate(7)],
      ],
    })
    const result = await runReplyLibraryRetirement(h.deps)
    expect(result).toMatchObject({
      outcome: 'failed',
      code: 'retirement_capped',
      pages: 3,
      changed: 6,
      capped: true,
    })
    expect(h.retireLegacyLibraryLinks).toHaveBeenCalledTimes(6)
  })

  it('refuses to certify from empty pages while the independent count finds a row', async () => {
    const h = harness({
      pages: [[]],
      inspection: { ...ZERO, remaining: 1, malformed: 1 },
    })
    const result = await runReplyLibraryRetirement(h.deps)
    expect(result).toMatchObject({
      outcome: 'failed',
      code: 'retirement_residual',
      residual: { remaining: 1, malformed: 1 },
    })
  })

  it('closes a failed run and rethrows when a candidate read fails', async () => {
    const h = harness({ pageError: new Error('read failed') })
    await expect(runReplyLibraryRetirement(h.deps)).rejects.toThrow(/read failed/)
    expect(closed(h)).toMatchObject({ outcome: 'failed', errorCode: 'retirement_failed' })
    expect(h.retireLegacyLibraryLinks).not.toHaveBeenCalled()
  })

  it('restricts an approved organization scope and labels a restore run apart', async () => {
    const approved = {
      ...APPROVED,
      scope: { kind: 'organizations' as const, organizationIds: ['org-a'] },
    }
    const h = harness({ pages: [[candidate(1)]] })
    const result = await runReplyLibraryRetirement({
      ...h.deps,
      approved,
      binding: approved,
      admission: {
        trigger: 'restore',
        recoveryRunId: uuid(9),
        journalHead: '0174_synthetic_head',
        revalidate: h.revalidate,
      },
    })
    expect(result).toMatchObject({
      outcome: 'certified',
      subject: 'reply_library.legacy_links_retired:restore',
    })
    expect(h.statements.find((s) => s.includes('ORDER BY'))).toContain(
      'reply.organization_id IN ($1)',
    )
  })
})
