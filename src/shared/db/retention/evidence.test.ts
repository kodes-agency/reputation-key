import { describe, expect, it, vi } from 'vitest'
import { PgDialect } from 'drizzle-orm/pg-core'
import type { SQL } from 'drizzle-orm'
import type { Database } from '#/shared/db'
import {
  RETENTION_POLICY_VERSION,
  RETENTION_SUBJECT_RELEASES,
  closeRetentionRun,
  openRetentionRun,
  retentionRunSubject,
} from './evidence'

it('stamps snapshot run clean-up evidence with the policy that includes its subject', async () => {
  const execute = vi.fn(async (_query: SQL) => ({ rows: [{ id: 'run-id' }] }))
  const db = { execute } as unknown as Database
  const at = new Date('2026-11-09T00:00:00Z')
  const id = await openRetentionRun(
    db,
    'review_provider_snapshot_runs.superseded',
    500,
    at,
  )
  expect(id).toBe('run-id')
  await closeRetentionRun(db, id, {
    finishedAt: at,
    rowsDeleted: 2,
    outcome: 'completed',
  })
  const dialect = new PgDialect()
  expect(dialect.sqlToQuery(execute.mock.calls[0]![0]).params).toEqual([
    'review_provider_snapshot_runs.superseded',
    at,
    500,
    14,
  ])
  expect(dialect.sqlToQuery(execute.mock.calls[1]![0]).params).toEqual([
    at,
    0,
    2,
    0,
    'completed',
    null,
    14,
    'run-id',
  ])
})

describe('released retention subject sets', () => {
  it('advances the policy by one serial version per released subject set, from 13', () => {
    expect(RETENTION_SUBJECT_RELEASES.map(({ policyVersion }) => policyVersion)).toEqual(
      RETENTION_SUBJECT_RELEASES.map((_, index) => 14 + index),
    )
    expect(RETENTION_POLICY_VERSION).toBe(
      RETENTION_SUBJECT_RELEASES[RETENTION_SUBJECT_RELEASES.length - 1]?.policyVersion,
    )
  })

  it('releases local selection expiry as policy 14, once', () => {
    expect(RETENTION_SUBJECT_RELEASES[0]).toEqual({
      policyVersion: 14,
      subjects: ['reply_selection.expired'],
    })
    const subjects = RETENTION_SUBJECT_RELEASES.flatMap(({ subjects }) => subjects)
    expect(new Set(subjects).size).toBe(subjects.length)
    expect(Object.isFrozen(RETENTION_SUBJECT_RELEASES)).toBe(true)
    expect(RETENTION_SUBJECT_RELEASES.every((release) => Object.isFrozen(release))).toBe(
      true,
    )
  })

  it('keeps scheduled evidence under the bare subject and labels every other run', () => {
    expect(
      (['scheduled', 'operator', 'trial', 'restore'] as const).map((trigger) =>
        retentionRunSubject('reply_selection.expired', trigger),
      ),
    ).toEqual([
      'reply_selection.expired',
      'reply_selection.expired:operator',
      'reply_selection.expired:trial',
      'reply_selection.expired:restore',
    ])
  })

  it('leaves subjects released before policy 14 unlabelled, so existing runs read as before', () => {
    expect(retentionRunSubject('audit_logs', 'operator')).toBe('audit_logs')
    expect(retentionRunSubject('ai_review_analyses.v3_expired', 'restore')).toBe(
      'ai_review_analyses.v3_expired',
    )
  })

  it('stamps a labelled run with the current policy', async () => {
    const execute = vi.fn(async (_query: SQL) => ({ rows: [{ id: 'run-id' }] }))
    const at = new Date('2026-12-16T03:00:00Z')
    await openRetentionRun(
      { execute } as unknown as Database,
      retentionRunSubject('reply_selection.expired', 'operator'),
      500,
      at,
    )
    expect(new PgDialect().sqlToQuery(execute.mock.calls[0]![0]).params).toEqual([
      'reply_selection.expired:operator',
      at,
      500,
      14,
    ])
  })
})
