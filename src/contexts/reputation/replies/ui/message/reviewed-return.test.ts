import { describe, expect, it } from 'vitest'
import type {
  ReplyDetailWarningGroup,
  ReplyDetailWarningPart,
} from '../../reply-detail.contracts'
import type { ReviewedAction } from '../../reviewed-reply.contracts'
import {
  RETURN_COPY,
  returnDescription,
  returnReasons,
  reviewedGate,
  type ReviewedThread,
} from './reviewed-return'

const SHOWN = {
  id: 'e510c92f-cc4f-408f-9f64-fc06941ca008',
  reviewId: '0189c5e1-0174-41f0-bf41-09fc0d607a72',
  stateRevision: 7,
  publicationCycle: 1,
} as const

function part(kind: 'signer' | 'contact'): ReplyDetailWarningPart {
  return {
    blockId:
      kind === 'signer'
        ? '0b8f6a52-6f4e-4d38-9d1f-3c5a8a1f0c11'
        : '4c1d2e3f-5a6b-4c7d-8e9f-0a1b2c3d4e5f',
    kind,
    attachedLanguageTag: 'en-Latn',
    highlights: [],
    absent: false,
    cleanupRequired: false,
    reasons: ['retired'],
    actions: ['remove'],
  }
}
const group = (...parts: ReplyDetailWarningPart[]): ReplyDetailWarningGroup => ({
  blockIds: parts.map((p) => p.blockId),
  highlights: [],
  parts,
})

function action(changes: Partial<ReviewedAction> = {}): ReviewedAction {
  return {
    reviewId: SHOWN.reviewId,
    expectedReply: { id: SHOWN.id, stateRevision: SHOWN.stateRevision },
    expectedInputVersion: 'a5358209-41e1-4554-bbc7-fb7d88e0c511',
    observedCycle: SHOWN.publicationCycle,
    warnings: [],
    origin: 'manual',
    decision: { kind: 'approve' },
    staleSelection: false,
    shorter: false,
    ...changes,
  }
}
const onReturn = async () => undefined
const thread = (a: ReviewedAction | null, invalidated = false): ReviewedThread => ({
  action: a,
  invalidated,
  onReturn,
})
const ret = (
  reasons: Extract<ReviewedAction['decision'], { kind: 'return' }>['reasons'],
  cause: 'policy' | 'source_changed' | 'ai_draft_withdrawn' = 'policy',
) => ({ kind: 'return' as const, cause, reasons })

const PENDING = ['approve', 'reject'] as const
const FAILED = ['retry', 'deleteReply'] as const

describe('reviewedGate', () => {
  it('leaves the legacy actions untouched without a reviewed decision', () => {
    expect(reviewedGate({ actions: PENDING, reply: SHOWN })).toEqual({
      actions: PENDING,
      offer: null,
      notice: null,
    })
  })

  it('keeps approval only for a matching approve decision', () => {
    expect(
      reviewedGate({ actions: PENDING, reply: SHOWN, reviewed: thread(action()) }),
    ).toMatchObject({ actions: ['approve', 'reject'], offer: null, notice: null })
    const retry = reviewedGate({
      actions: PENDING,
      reply: SHOWN,
      reviewed: thread(action({ decision: { kind: 'retry' } })),
    })
    expect(retry.actions).toEqual(['reject'])
    expect(retry.notice).toBe(RETURN_COPY.unavailable)
  })

  it('keeps retry only for a matching retry decision', () => {
    const ok = reviewedGate({
      actions: FAILED,
      reply: SHOWN,
      reviewed: thread(action({ decision: { kind: 'retry' } })),
    })
    expect(ok.actions).toEqual(['retry', 'deleteReply'])
    const approve = reviewedGate({
      actions: FAILED,
      reply: SHOWN,
      reviewed: thread(action()),
    })
    expect(approve.actions).toEqual(['deleteReply'])
  })

  it('withholds publication and return when the check is missing or invalidated', () => {
    for (const reviewed of [
      thread(null),
      thread(action(), true),
      thread(action({ decision: ret(['changed'], 'source_changed') }), true),
      thread(action({ decision: { kind: 'blocked' } })),
    ]) {
      const gate = reviewedGate({ actions: PENDING, reply: SHOWN, reviewed })
      expect(gate.actions).toEqual(['reject'])
      expect(gate.offer).toBeNull()
      expect(gate.notice).toBe(
        reviewed.invalidated ? RETURN_COPY.invalidated : RETURN_COPY.unavailable,
      )
    }
  })

  it('withholds everything for a decision about another reply, revision or cycle', () => {
    for (const changes of [
      { expectedReply: { id: SHOWN.id, stateRevision: 8 } },
      { observedCycle: 2 },
      { reviewId: '9fa7a7ac-0384-488a-a044-071547a326cc' },
    ]) {
      const gate = reviewedGate({
        actions: FAILED,
        reply: SHOWN,
        reviewed: thread(action({ ...changes, decision: { kind: 'retry' } })),
      })
      expect(gate.actions).toEqual(['deleteReply'])
      expect(gate.offer).toBeNull()
    }
    expect(
      reviewedGate({ actions: PENDING, reply: null, reviewed: thread(action()) }).actions,
    ).toEqual(['reject'])
  })

  it('replaces approval or retry with a return and keeps reject and delete', () => {
    const decision = ret(['changed'], 'source_changed')
    const pending = reviewedGate({
      actions: PENDING,
      reply: SHOWN,
      reviewed: thread(action({ decision })),
    })
    expect(pending.actions).toEqual(['reject'])
    expect(pending.offer?.reasons).toEqual([RETURN_COPY.changed])
    expect(pending.offer?.onReturn).toBe(onReturn)
    expect(pending.notice).toBeNull()
    const failed = reviewedGate({
      actions: FAILED,
      reply: SHOWN,
      reviewed: thread(action({ decision })),
    })
    expect(failed.actions).toEqual(['deleteReply'])
    expect(failed.offer).not.toBeNull()
  })

  it('never offers a return on an uncertain send, and keeps its check', () => {
    const gate = reviewedGate({
      actions: ['check'],
      reply: SHOWN,
      reviewed: thread(action({ decision: ret(['missing']) })),
    })
    expect(gate).toEqual({ actions: ['check'], offer: null, notice: null })
  })

  it('gates editing a published reply on the edit decision', () => {
    const edit = reviewedGate({
      actions: ['editPublished'],
      reply: SHOWN,
      reviewed: thread(action({ decision: { kind: 'edit' } })),
    })
    expect(edit.actions).toEqual(['editPublished'])
    const lost = reviewedGate({
      actions: ['editPublished'],
      reply: SHOWN,
      reviewed: thread(null),
    })
    expect(lost).toEqual({ actions: [], offer: null, notice: RETURN_COPY.unavailable })
  })

  it('says nothing on a row with no publication action to withhold', () => {
    expect(
      reviewedGate({ actions: ['editRejected'], reply: SHOWN, reviewed: thread(null) }),
    ).toEqual({ actions: ['editRejected'], offer: null, notice: null })
  })
})

describe('returnReasons', () => {
  it('keeps every independent reason: missing proof and a signer', () => {
    expect(
      returnReasons(
        action({
          decision: ret(['missing', 'details']),
          warnings: [group(part('signer'))],
        }),
      ),
    ).toEqual([RETURN_COPY.missing, RETURN_COPY.signer])
  })

  it('names a changed guest review alongside a contact', () => {
    expect(
      returnReasons(
        action({
          decision: ret(['changed', 'details'], 'source_changed'),
          warnings: [group(part('contact'), part('signer'))],
        }),
      ),
    ).toEqual([RETURN_COPY.changed, RETURN_COPY.signer, RETURN_COPY.contact])
  })

  it('names an expired local selection even with a matching guest', () => {
    expect(
      returnReasons(
        action({ origin: 'local', decision: ret(['wording']), staleSelection: true }),
      ),
    ).toEqual([RETURN_COPY.wording])
    expect(
      returnReasons(action({ origin: 'local', decision: ret([]), staleSelection: true })),
    ).toEqual([RETURN_COPY.wording])
  })

  it('names the writer, the content and an unnamed part', () => {
    expect(
      returnReasons(
        action({ origin: 'provider', decision: ret(['writer', 'details', 'content']) }),
      ),
    ).toEqual([RETURN_COPY.writer, RETURN_COPY.details, RETURN_COPY.content])
  })

  it('carries an attachment warning even when the decision does not list it', () => {
    expect(
      returnReasons(
        action({ decision: ret(['content']), warnings: [group(part('signer'))] }),
      ),
    ).toEqual([RETURN_COPY.signer, RETURN_COPY.content])
  })
})

describe('returnDescription', () => {
  it('warns before an unchanged AI suggestion is withdrawn', () => {
    const text = returnDescription(
      action({ origin: 'provider', decision: ret(['changed'], 'ai_draft_withdrawn') }),
    )
    expect(text).toBe(RETURN_COPY.withdraws)
  })

  it('says what stays for manual and local work', () => {
    expect(returnDescription(action({ decision: ret(['missing']) }))).toBe(
      RETURN_COPY.keepsManual,
    )
    expect(
      returnDescription(action({ origin: 'local', decision: ret(['wording']) })),
    ).toBe(RETURN_COPY.keepsLocal)
  })
})
