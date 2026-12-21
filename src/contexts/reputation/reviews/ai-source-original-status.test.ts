// Review context — the bounded original-text status `readForAi` attaches to the
// scoped observation (design C, "Distinguish no comment from a missing
// original"). The status separates a review with no words at all from one whose
// only surviving words are Google's machine translation; the translation itself
// is never read out.

import { PgDialect } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'
import type { Database } from '#/shared/db'
import { organizationId, propertyId, reviewId } from '#/shared/domain/ids'
import { computeAiReviewSourceProvenance } from './ai-review-source.server'
import type {
  AiReviewSourceReadRequest,
  AiReviewSourceResult,
} from './ai-review-source.port.server'
import { aiReviewOriginalStatus } from './ai-source-original-status.server'
import { aiSourceLookupSql } from './ai-source-lookup.server'
import { createReviewRepository } from './review-repository.server'
import { replyScopeEffects } from '#/contexts/reputation/public-api'

const REVIEWED_AT = Date.parse('2026-12-01T10:00:00.000Z')
const EXPIRES_AT = Date.parse('2027-01-01T10:00:00.000Z')
const READ: AiReviewSourceReadRequest = {
  organizationId: organizationId('org-ai-original-status-111111111111'),
  propertyId: propertyId('7f700000-0000-4000-8000-000000000001'),
  reviewId: reviewId('7f700000-0000-4000-8000-0000000000a1'),
  expected: { kind: 'reply', sourceEpoch: 0, sourceRevision: 3 },
}

describe('aiReviewOriginalStatus', () => {
  it('is original_present for an available nonempty original, translated or not', () => {
    expect(
      aiReviewOriginalStatus({ storedText: 'Отлично!', translationProse: true }),
    ).toBe('original_present')
    expect(
      aiReviewOriginalStatus({ storedText: 'Great stay', translationProse: false }),
    ).toBe('original_present')
  })

  it('is no_comment only when both sides are known empty', () => {
    expect(aiReviewOriginalStatus({ storedText: null, translationProse: false })).toBe(
      'no_comment',
    )
    expect(aiReviewOriginalStatus({ storedText: ' \n\t', translationProse: false })).toBe(
      'no_comment',
    )
  })

  it('reads a bare recognised marker with no prose on either side as no_comment', () => {
    for (const storedText of [
      '(Translated by Google)',
      '(Translated by Google)\n\n(Original)\n',
      '(Original)',
    ]) {
      expect(aiReviewOriginalStatus({ storedText, translationProse: false })).toBe(
        'no_comment',
      )
    }
  })

  it('is original_unavailable when only translated words remain', () => {
    expect(aiReviewOriginalStatus({ storedText: null, translationProse: true })).toBe(
      'original_unavailable',
    )
    // A row stored before the provider split kept the whole envelope as text.
    expect(
      aiReviewOriginalStatus({
        storedText: '(Translated by Google) My card was charged twice',
        translationProse: false,
      }),
    ).toBe('original_unavailable')
  })

  it('does not pass the mixed text of a legacy envelope as a digest-bound original', () => {
    expect(
      aiReviewOriginalStatus({
        storedText: '(Translated by Google) Great\n\n(Original)\nСтрахотно',
        translationProse: false,
      }),
    ).toBe('original_unavailable')
  })

  it('never proves emptiness from a value it cannot read', () => {
    for (const translationProse of [null, undefined, 'false', 0]) {
      expect(aiReviewOriginalStatus({ storedText: null, translationProse })).toBe(
        'original_unavailable',
      )
    }
    expect(aiReviewOriginalStatus({ storedText: 42, translationProse: false })).toBe(
      'original_unavailable',
    )
  })
})

type Row = Record<string, unknown>

function rowFor(
  text: string | null,
  translationProse: unknown,
  overrides: Row = {},
): Row {
  const provenance = computeAiReviewSourceProvenance({
    text,
    rating: 5,
    languageCode: 'bg',
    reviewedAtEpochMillis: REVIEWED_AT,
    reviewerDisplayName: null,
  })
  return {
    source_epoch: 0,
    source_revision: 3,
    analysis_sequence: 7,
    content_expires_at_epoch_millis: EXPIRES_AT,
    reviewed_at_epoch_millis: REVIEWED_AT,
    ai_source_byte_length: provenance.byteLength,
    ai_source_digest: provenance.digest,
    raw_source_bytes: Buffer.byteLength(text ?? '') + 2,
    is_unexpired: true,
    text,
    rating: 5,
    language_code: 'bg',
    reviewer_name: null,
    has_translated_prose: translationProse,
    ...overrides,
  }
}

const dialect = new PgDialect()

/** A database whose one read answers `row` and records every statement. */
function databaseAnswering(row: Row | undefined) {
  const statements: string[] = []
  const db = {
    transaction: async (run: (tx: unknown) => Promise<unknown>) =>
      run({
        execute: async (query: Parameters<typeof dialect.sqlToQuery>[0]) => {
          statements.push(dialect.sqlToQuery(query).sql)
          return { rows: row === undefined ? [] : [row] }
        },
      }),
  } as unknown as Database
  return { db, statements }
}

async function readWith(row: Row | undefined, request = READ) {
  const { db, statements } = databaseAnswering(row)
  const repo = createReviewRepository(
    db,
    () => new Date('2026-12-16T09:00:00.000Z'),
    undefined,
    replyScopeEffects,
  )
  return { result: await repo.readForAi(request), statements }
}

function statusOf(result: AiReviewSourceResult) {
  if (result.status !== 'available') throw new Error(`denied: ${result.status}`)
  return result.observation.originalStatus
}

describe('reviewRepository.readForAi original status', () => {
  it('waits for a split revision when the stored digest still covers both languages', async () => {
    for (const text of [
      '(Translated by Google) Great\n\n(Original)\nСтрахотно',
      'Страхотно\n\n(Translated by Google)\nGreat',
    ]) {
      const { result } = await readWith(rowFor(text, false), { ...READ, sentences: true })
      expect(statusOf(result)).toBe('original_unavailable')
    }
  })
  it('attaches original_present to the initial read of a translated review', async () => {
    const { result, statements } = await readWith(rowFor('Страхотно място', true))
    expect(statusOf(result)).toBe('original_present')
    expect(result).toMatchObject({
      status: 'available',
      observation: { text: 'Страхотно място', languageCode: 'bg' },
    })
    expect(statements).toHaveLength(1)
  })

  it('answers the same status on a same-time reread of the same revision', async () => {
    const row = rowFor(null, true)
    const first = await readWith(row)
    const second = await readWith(row)
    expect(statusOf(first.result)).toBe('original_unavailable')
    expect(second.result).toEqual(first.result)
  })

  it('reads a review with no words on either side as no_comment', async () => {
    const { result } = await readWith(rowFor(null, false))
    expect(statusOf(result)).toBe('no_comment')
    expect(result).toMatchObject({ observation: { text: null } })
  })

  it('reads a translation-only review as original_unavailable, even at five stars', async () => {
    const { result } = await readWith(rowFor(null, true))
    expect(statusOf(result)).toBe('original_unavailable')
    expect(result).toMatchObject({ observation: { text: null, rating: 5 } })
  })

  it('does not prove emptiness when the translation flag is missing', async () => {
    const { result } = await readWith(rowFor(null, null))
    expect(statusOf(result)).toBe('original_unavailable')
  })

  it('attaches the status alongside the numbered sentences', async () => {
    const { result } = await readWith(rowFor('Clean room. Kind staff.', true), {
      ...READ,
      sentences: true,
    })
    expect(statusOf(result)).toBe('original_present')
    expect(result).toMatchObject({ observation: { sentences: expect.any(Array) } })
  })

  it('returns no translated prose and adds no field beyond the status', async () => {
    const { result } = await readWith(
      rowFor(null, true, { translated_text: 'My card was charged twice' }),
    )
    expect(JSON.stringify(result)).not.toContain('charged')
    expect(
      result.status === 'available' && Object.keys(result.observation).sort(),
    ).toEqual([
      'analysisSequence',
      'contentExpiresAtEpochMillis',
      'kind',
      'languageCode',
      'organizationId',
      'originalStatus',
      'propertyId',
      'rating',
      'reviewId',
      'reviewedAtEpochMillis',
      'sourceEpoch',
      'sourceRevision',
      'text',
    ])
  })

  it('keeps a denied or expired read denied, with no status', async () => {
    expect((await readWith(rowFor(null, false, { is_unexpired: false }))).result).toEqual(
      { status: 'expired' },
    )
    expect((await readWith(rowFor(null, false, { source_revision: 4 }))).result).toEqual({
      status: 'source_revision_changed',
    })
    expect((await readWith(rowFor(null, false, { source_epoch: 1 }))).result).toEqual({
      status: 'source_epoch_changed',
    })
    expect((await readWith(undefined)).result).toEqual({ status: 'not_found' })
    expect(
      (await readWith(rowFor(null, false, { ai_source_digest: 'f'.repeat(64) }))).result,
    ).toEqual({ status: 'policy_unavailable' })
  })
})

describe('aiSourceLookupSql', () => {
  it('selects the translation only as a boolean and writes nothing', () => {
    const { sql } = dialect.sqlToQuery(aiSourceLookupSql(READ))
    expect(sql).toMatch(/AS has_translated_prose/)
    // Every mention of the column sits inside the boolean expression: no
    // projection hands the translated prose back.
    const mentions = sql.match(/translated_text/g) ?? []
    expect(mentions).toHaveLength(1)
    expect(sql).not.toMatch(/translated_text\s+AS/i)
    expect(sql.trimStart()).toMatch(/^WITH captured AS/)
    expect(sql).not.toMatch(/\b(INSERT|UPDATE|DELETE)\b/i)
  })
})
