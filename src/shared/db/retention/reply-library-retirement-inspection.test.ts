import { describe, expect, it, vi } from 'vitest'
import { PgDialect } from 'drizzle-orm/pg-core'
import type { SQL } from 'drizzle-orm'
import type { Tx } from '#/shared/outbox/commit'
import {
  REPLY_LIBRARY_RETIREMENT_ORDER,
  inspectReplyLibraryRetirement,
  listReplyLibraryRetirementCandidates,
} from './reply-library-retirement-inspection'

const dialect = new PgDialect()
const text = (query: SQL) => dialect.sqlToQuery(query).sql.replace(/\s+/g, ' ')
const params = (query: SQL) => dialect.sqlToQuery(query).params

const REVIEW = '00000000-0000-4000-8000-000000000001'
const REPLY = '00000000-0000-4000-8000-000000000002'
const PROPERTY = '00000000-0000-4000-8000-000000000003'

function fakeTx(rows: ReadonlyArray<Record<string, unknown>> | undefined) {
  const execute = vi.fn(async (_query: SQL) => ({ rows: rows ?? [] }))
  return { tx: { execute } as unknown as Tx, execute }
}

const candidateRow = (overrides: Record<string, unknown> = {}) => ({
  organization_id: 'org-a',
  property_id: PROPERTY,
  review_id: REVIEW,
  reply_id: REPLY,
  state_revision: '7',
  publication_cycle: '2',
  ...overrides,
})

describe('independent primary inspection', () => {
  it('counts every row with any member of the four-column tuple in one unbounded read', async () => {
    const { tx, execute } = fakeTx([
      {
        remaining: 5,
        malformed: '1',
        held: 2,
        orphaned: 0,
        active_dependencies: 1,
        voice_only: 3,
      },
    ])
    const result = await inspectReplyLibraryRetirement(tx)
    expect(result).toEqual({
      remaining: 5,
      malformed: 1,
      held: 2,
      orphaned: 0,
      activeDependencies: 1,
      voiceOnly: 3,
    })
    expect(execute).toHaveBeenCalledTimes(1)
    const statement = text(execute.mock.calls[0]![0])
    expect(statement).toContain(
      'num_nonnulls(reply.template_layer, reply.template_ref, reply.template_revision, reply.template_wording_key) > 0',
    )
    expect(statement).toContain('FROM replies AS reply')
    // Independent of the walk: no join filter, no cursor, no lock skipping, no page bound.
    expect(statement).not.toMatch(/\bLIMIT\b|SKIP LOCKED|FOR UPDATE|JOIN reviews/)
    expect(statement).not.toMatch(/\b(UPDATE|DELETE|INSERT)\b/)
    expect(statement).toContain('operational_action_history_legal_holds')
    expect(params(execute.mock.calls[0]![0])).toEqual([])
  })

  it('fails on an unreadable count rather than report a zero', async () => {
    for (const row of [
      {
        remaining: -1,
        malformed: 0,
        held: 0,
        orphaned: 0,
        active_dependencies: 0,
        voice_only: 0,
      },
      {
        remaining: 'x',
        malformed: 0,
        held: 0,
        orphaned: 0,
        active_dependencies: 0,
        voice_only: 0,
      },
      { malformed: 0, held: 0, orphaned: 0, active_dependencies: 0, voice_only: 0 },
    ]) {
      await expect(inspectReplyLibraryRetirement(fakeTx([row]).tx)).rejects.toThrow(
        /unreadable count/,
      )
    }
    await expect(inspectReplyLibraryRetirement(fakeTx(undefined).tx)).rejects.toThrow(
      /no inspection result/,
    )
  })
})

describe('candidate pages', () => {
  it('reads at most the page size in organization, property, review and reply order', async () => {
    const { tx, execute } = fakeTx([candidateRow()])
    const page = await listReplyLibraryRetirementCandidates(tx, {
      scope: { kind: 'all' },
      after: null,
      limit: 100,
    })
    expect(page).toEqual([
      {
        organizationId: 'org-a',
        propertyId: PROPERTY,
        reviewId: REVIEW,
        replyId: REPLY,
        stateRevision: 7,
        publicationCycle: 2,
      },
    ])
    expect(REPLY_LIBRARY_RETIREMENT_ORDER).toEqual([
      'organization_id',
      'property_id',
      'review_id',
      'reply_id',
    ])
    const statement = text(execute.mock.calls[0]![0])
    expect(statement).toContain(
      'ORDER BY reply.organization_id, review.property_id, reply.review_id, reply.id',
    )
    expect(statement).toContain('review.organization_id = reply.organization_id')
    expect(statement).toMatch(/LIMIT \$\d+/)
    expect(statement).not.toMatch(/\b(UPDATE|DELETE|INSERT)\b|SKIP LOCKED/)
    expect(params(execute.mock.calls[0]![0])).toEqual([100])
  })

  it('resumes strictly after the last visited key', async () => {
    const { tx, execute } = fakeTx([])
    await listReplyLibraryRetirementCandidates(tx, {
      scope: { kind: 'all' },
      after: {
        organizationId: 'org-a',
        propertyId: PROPERTY,
        reviewId: REVIEW,
        replyId: REPLY,
      },
      limit: 10,
    })
    const query = execute.mock.calls[0]![0]
    expect(text(query)).toMatch(
      /\(reply\.organization_id, review\.property_id, reply\.review_id, reply\.id\) > \(\$1, \$2::uuid, \$3::uuid, \$4::uuid\)/,
    )
    expect(params(query)).toEqual(['org-a', PROPERTY, REVIEW, REPLY, 10])
  })

  it('restricts an organization scope to its exact members', async () => {
    const { tx, execute } = fakeTx([])
    await listReplyLibraryRetirementCandidates(tx, {
      scope: { kind: 'organizations', organizationIds: ['org-a', 'org-b'] },
      after: null,
      limit: 5,
    })
    const query = execute.mock.calls[0]![0]
    expect(text(query)).toContain('reply.organization_id IN ($1, $2)')
    expect(params(query)).toEqual(['org-a', 'org-b', 5])
  })

  it('refuses a page outside 1–100', async () => {
    for (const limit of [0, 101, 1.5]) {
      await expect(
        listReplyLibraryRetirementCandidates(fakeTx([]).tx, {
          scope: { kind: 'all' },
          after: null,
          limit,
        }),
      ).rejects.toThrow(/invalid page size/)
    }
  })

  it('fails on a candidate whose scope it cannot read', async () => {
    for (const bad of [
      { organization_id: '' },
      { property_id: null },
      { review_id: 'not-a-uuid' },
      { state_revision: '0' },
      { state_revision: '9007199254740992' },
      { publication_cycle: '-1' },
    ]) {
      await expect(
        listReplyLibraryRetirementCandidates(fakeTx([candidateRow(bad)]).tx, {
          scope: { kind: 'all' },
          after: null,
          limit: 1,
        }),
      ).rejects.toThrow(/unreadable candidate/)
    }
  })

  it('fails when the database returns more rows than the page allows', async () => {
    await expect(
      listReplyLibraryRetirementCandidates(fakeTx([candidateRow(), candidateRow()]).tx, {
        scope: { kind: 'all' },
        after: null,
        limit: 1,
      }),
    ).rejects.toThrow(/page overflow/)
  })
})
