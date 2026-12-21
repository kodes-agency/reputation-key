import { describe, expect, it } from 'vitest'
import type { ReplyTemplateListResultDto as ReplyTemplateListResult } from '#/contexts/reputation/library/contracts'
import {
  INITIAL_TEMPLATE_REQUESTS,
  isVerifiedLoadedReplyTemplate,
  matchesTemplatePreview,
  isLiveTemplateRequest,
  retargetTemplateRequests,
  settleTemplateRequest,
  startTemplateRequest,
  templateTitleIn,
} from './use-reply-template'

const APPRECIATION_ID = '73000000-0000-4000-8000-000000000001'
const APOLOGY_ID = '73000000-0000-4000-8000-000000000002'

describe('loaded template verification', () => {
  const loaded = {
    text: 'Thank you for your kind review.',
    replyLanguageTag: 'en-Latn',
    templateRef: 'builtin:RO5',
    templateRevision: 3,
    templateWordingKey: '3',
    hasAlternativeWording: true,
  }

  it('accepts the layered load result using its real ref and revision fields', () => {
    expect(isVerifiedLoadedReplyTemplate(loaded, 'builtin:RO5')).toBe(true)
  })

  it('acknowledges only the reviewed text, wording, tag and exact successor', () => {
    const id = APPRECIATION_ID
    const receipt = {
      kind: 'preview_library' as const,
      ref: loaded.templateRef,
      templateRevision: 3,
      choiceId: '3'.repeat(64),
      text: loaded.text,
      languageTag: 'en-Latn',
      expectedReply: { id, stateRevision: 7 },
      bodyOnly: true,
      unfinished: [],
      hasAlternativeWording: true,
      reviewed: { wordingKey: '3', inputVersion: 'f'.repeat(64), confirmation: 'signed' },
    }
    const acknowledgement = {
      origin: 'library_load' as const,
      ref: loaded.templateRef,
      templateRevision: 3,
      wordingKey: '3',
      choiceId: receipt.choiceId,
      successor: { id, stateRevision: 8 },
      restorationReceipt: null,
    }
    const result = {
      text: loaded.text,
      replyLanguageTag: loaded.replyLanguageTag,
      id,
      stateRevision: 8,
      acknowledgement,
    }
    expect(matchesTemplatePreview({ ...loaded, id, stateRevision: 8 }, receipt)).toBe(
      false,
    )
    for (const mismatch of [
      { ref: 'builtin:RO3' },
      { wordingKey: '1' },
      { templateRevision: 4 },
      { choiceId: '2'.repeat(64) },
      { successor: { id, stateRevision: 7 } },
    ]) {
      expect(
        matchesTemplatePreview(
          { ...result, acknowledgement: { ...acknowledgement, ...mismatch } },
          receipt,
        ),
      ).toBe(false)
    }
    expect(matchesTemplatePreview(result, receipt)).toBe(true)
    const unchanged = {
      ...result,
      stateRevision: 7,
      acknowledgement: {
        ...acknowledgement,
        predecessor: 'unchanged' as const,
        successor: { id, stateRevision: 7 },
      },
    }
    expect(matchesTemplatePreview(unchanged, receipt)).toBe(true)
    for (const mismatch of [
      { predecessor: undefined },
      { predecessor: 'saved' as const },
      { replyInputVersion: APOLOGY_ID },
      { restorationReceipt: 'unexpected' },
      { choiceId: '2'.repeat(64) },
    ])
      expect(
        matchesTemplatePreview(
          {
            ...unchanged,
            acknowledgement: { ...unchanged.acknowledgement, ...mismatch },
          },
          receipt,
        ),
      ).toBe(false)
    expect(matchesTemplatePreview({ ...unchanged, text: 'Different' }, receipt)).toBe(
      false,
    )
    expect(
      matchesTemplatePreview(
        {
          ...unchanged,
          stateRevision: 8,
          acknowledgement: {
            ...unchanged.acknowledgement,
            successor: acknowledgement.successor,
          },
        },
        receipt,
      ),
    ).toBe(false)
    for (const delta of [
      { id: APOLOGY_ID },
      { stateRevision: 7 },
      { stateRevision: 9 },
      { text: 'Different' },
      { replyLanguageTag: 'en-Latn-US' },
    ])
      expect(matchesTemplatePreview({ ...result, ...delta }, receipt)).toBe(false)
    expect(
      matchesTemplatePreview(
        {
          ...result,
          stateRevision: 1,
          acknowledgement: { ...acknowledgement, successor: { id, stateRevision: 1 } },
        },
        { ...receipt, expectedReply: null },
      ),
    ).toBe(true)
  })

  it('refuses a different ref or a missing layered revision', () => {
    expect(isVerifiedLoadedReplyTemplate(loaded, 'builtin:RO4')).toBe(false)
    expect(
      isVerifiedLoadedReplyTemplate({ ...loaded, templateRevision: null }, 'builtin:RO5'),
    ).toBe(false)
  })
})

const library: ReplyTemplateListResult = {
  groups: [
    {
      languageGroup: 'bg-Cyrl',
      templates: [
        {
          id: APPRECIATION_ID,
          title: 'Guest appreciation',
        },
        {
          id: APOLOGY_ID,
          title: 'Service apology',
        },
      ],
    },
  ],
  recommendedTemplateId: APPRECIATION_ID,
  recommendedReason: null,
}

describe('template title resolution (row 18)', () => {
  it('resolves a loaded id to its title in the library it was loaded from', () => {
    expect(templateTitleIn(library, APOLOGY_ID)).toBe('Service apology')
  })

  it('resolves an id absent from the library to no title', () => {
    expect(templateTitleIn(library, '73000000-0000-4000-8000-00000000ffff')).toBeNull()
  })

  it('resolves to no title when no library was fetched', () => {
    expect(templateTitleIn(null, APPRECIATION_ID)).toBeNull()
  })

  it('resolves to no title in a library with no templates for the language', () => {
    expect(
      templateTitleIn(
        {
          groups: [],
          recommendedTemplateId: null,
          recommendedReason: null,
        },
        APPRECIATION_ID,
      ),
    ).toBeNull()
  })
})

/**
 * The request ledger behind `useReplyTemplate`'s `isLoading`. The hook clears
 * `isLoading` in two places only: the `finally` of the LIVE request, and a
 * target change that discards one (`discarded: true`). A request dropped any
 * other way leaves the composer's textarea, Submit and every assist trigger
 * disabled until the manager leaves the item — the stuck state these pin.
 */
describe('template request ledger', () => {
  it('discards the live request when the target moves back before it returns (A → B → A)', () => {
    // A: the Bulgarian list loads and settles (the hook caches it).
    const bulgarian = startTemplateRequest(INITIAL_TEMPLATE_REQUESTS, 'property_default')
    const cached = settleTemplateRequest(bulgarian, bulgarian.sequence)
    // B: `Detect automatically` in the switch asks for the review list in the
    // same event that moves the target, so the move keeps the request.
    const review = startTemplateRequest(cached, 'review_language')
    const moved = retargetTemplateRequests(review, 'review_language')
    expect(moved.discarded).toBe(false)
    expect(isLiveTemplateRequest(moved.ledger, review.sequence)).toBe(true)

    // A again, before B returns: the cache answers, no request starts, and the
    // target moves back — the review request must be discarded AND reported.
    const back = retargetTemplateRequests(moved.ledger, 'property_default')

    expect(back.discarded).toBe(true)
    expect(isLiveTemplateRequest(back.ledger, review.sequence)).toBe(false)
  })

  it('discards the live request when the target becomes none (a saved-draft language)', () => {
    const live = startTemplateRequest(INITIAL_TEMPLATE_REQUESTS, 'property_default')

    const moved = retargetTemplateRequests(live, null)

    expect(moved.discarded).toBe(true)
    expect(isLiveTemplateRequest(moved.ledger, live.sequence)).toBe(false)
  })

  it('reports nothing discarded when no request is in flight', () => {
    const live = startTemplateRequest(INITIAL_TEMPLATE_REQUESTS, 'property_default')
    const settled = settleTemplateRequest(live, live.sequence)

    expect(retargetTemplateRequests(settled, 'review_language').discarded).toBe(false)
  })

  it('lets a newer request supersede an older one without settling it', () => {
    const first = startTemplateRequest(INITIAL_TEMPLATE_REQUESTS, 'property_default')
    const second = startTemplateRequest(first, 'property_default')

    expect(isLiveTemplateRequest(second, first.sequence)).toBe(false)
    // A stale settle leaves the newer request live.
    expect(settleTemplateRequest(second, first.sequence)).toBe(second)
  })

  it('returns new ledgers rather than changing the one it was given', () => {
    const live = startTemplateRequest(INITIAL_TEMPLATE_REQUESTS, 'review_language')

    retargetTemplateRequests(live, 'property_default')

    expect(INITIAL_TEMPLATE_REQUESTS).toEqual({ sequence: 0, liveKind: null })
    expect(live).toEqual({ sequence: 1, liveKind: 'review_language' })
  })
})
