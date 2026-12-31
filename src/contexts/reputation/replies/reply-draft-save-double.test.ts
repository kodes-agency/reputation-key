// The shared draft save double (reply-operations.test-fixtures.ts) held to the
// save decision, and the draft use case driven through it.
//
// Every expected row below is written out by hand from the decision, never
// computed by the double: same words on a draft change nothing; the same words
// on a rejected reply reopen it once with everything it held; a genuine edit
// ends the adoption; a stale base, a retried success and a metadata
// substitution on unchanged words write nothing. The real locks, counters and
// invalidation are the PostgreSQL model test's (reply-workflow.model.integration.test.ts).

import { describe, expect, it, vi } from 'vitest'
import { draftReply } from './reply-operations.server'
import type { Reply } from '../domain/review-types'
import { aiTextRuleOf, publishedTextRule } from '../domain/reply-ai-text'
import {
  managerVerdict,
  type CommandEvidence,
  type OracleReply,
} from '../domain/reply-workflow-oracle.test-fixtures'
import {
  NOW,
  REPLY_ID,
  REVIEW_ID,
  MANAGER_CTX,
  USER_ID,
  createDraftSaveDouble,
  depsWith,
  makeReply,
} from './reply-operations.test-fixtures'

const LATER = new Date('2025-06-01T12:05:00Z')
const AI_WORDS = 'Thank you for staying with us.'
const VOICE = {
  closing: 1,
  signOff: 0,
  contactSentence: 0,
  emoji: 0,
  includeContact: false,
} as const

/** An adopted AI draft at revision 7, with its attachments. The unresolved
 * detail stands in for the detail blocks a saved draft may carry. */
const AI_DRAFT_AT_7 = {
  ...makeReply({
    text: AI_WORDS,
    aiGenerated: true,
    stateRevision: 7,
    replyLanguageTag: 'en-GB',
    voiceDigest: 'voice-digest-1',
    voiceChoices: VOICE,
  }),
  unresolvedDetail: { blockId: 'contact-1', state: 'unresolved' },
} satisfies Reply & Record<string, unknown>

const REJECTED_AI_AT_7 = {
  ...AI_DRAFT_AT_7,
  status: 'rejected' as const,
  rejectedBy: USER_ID,
  rejectionReason: 'Warmer, please',
}

describe('the shared draft save double', () => {
  it('keeps a draft at revision 7 when the same words are saved', async () => {
    const double = createDraftSaveDouble(AI_DRAFT_AT_7)

    const saved = await double.saveDraft(AI_DRAFT_AT_7, { text: AI_WORDS }, LATER)

    expect(saved).toEqual(AI_DRAFT_AT_7)
    expect(double.current()).toEqual(AI_DRAFT_AT_7)
    expect(double.writes()).toBe(0)
  })

  it('treats a change of surrounding whitespace as the same words, and keeps the stored text', async () => {
    const double = createDraftSaveDouble(AI_DRAFT_AT_7)

    const saved = await double.saveDraft(
      AI_DRAFT_AT_7,
      { text: `  ${AI_WORDS}\n` },
      LATER,
    )

    expect(saved).toMatchObject({ text: AI_WORDS, stateRevision: 7, aiGenerated: true })
    expect(double.writes()).toBe(0)
  })

  it('reopens unchanged rejected text at 7 as a draft at 8 with the same authorship, attachments, binding and expiry', async () => {
    const double = createDraftSaveDouble(REJECTED_AI_AT_7)

    const saved = await double.saveDraft(REJECTED_AI_AT_7, { text: AI_WORDS }, LATER)

    expect(saved).toEqual({
      ...makeReply({
        text: AI_WORDS,
        aiGenerated: true,
        stateRevision: 8,
        replyLanguageTag: 'en-GB',
        voiceDigest: 'voice-digest-1',
        voiceChoices: VOICE,
        status: 'draft',
        rejectedBy: null,
        rejectionReason: null,
        updatedAt: LATER,
      }),
      unresolvedDetail: { blockId: 'contact-1', state: 'unresolved' },
    })
    expect(double.writes()).toBe(1)
  })

  it('cannot advance again when the reopen is retried after a lost acknowledgement', async () => {
    const double = createDraftSaveDouble(REJECTED_AI_AT_7)
    await double.saveDraft(REJECTED_AI_AT_7, { text: AI_WORDS }, LATER)

    // The retry names the base it was sent from: that base is gone.
    await expect(
      double.saveDraft(REJECTED_AI_AT_7, { text: AI_WORDS }, LATER),
    ).resolves.toBeNull()
    // Re-read, the same words are a no-op on the draft.
    const reread = double.current()!
    await expect(
      double.saveDraft(reread, { text: AI_WORDS }, LATER),
    ).resolves.toMatchObject({ status: 'draft', stateRevision: 8, aiGenerated: true })
    expect(double.writes()).toBe(1)
  })

  it('ends the adoption on a real body edit from 8 to 9 and leaves the unresolved detail flagged', async () => {
    const double = createDraftSaveDouble(REJECTED_AI_AT_7)
    const reopened = (await double.saveDraft(REJECTED_AI_AT_7, { text: AI_WORDS }))!

    const edited = await double.saveDraft(
      reopened,
      { text: 'Thank you, we hope to see you again.' },
      LATER,
    )

    expect(edited).toEqual({
      ...makeReply({
        text: 'Thank you, we hope to see you again.',
        aiGenerated: false,
        stateRevision: 9,
        replyLanguageTag: 'en-GB',
        voiceDigest: 'voice-digest-1',
        voiceChoices: VOICE,
        status: 'draft',
        rejectedBy: null,
        rejectionReason: null,
        updatedAt: LATER,
      }),
      unresolvedDetail: { blockId: 'contact-1', state: 'unresolved' },
    })
    expect(double.writes()).toBe(2)
  })

  it('rejects a competing save from a base another save has moved past', async () => {
    const double = createDraftSaveDouble(AI_DRAFT_AT_7)

    const first = await double.saveDraft(AI_DRAFT_AT_7, { text: 'First manager' }, LATER)
    const second = await double.saveDraft(
      AI_DRAFT_AT_7,
      { text: 'Second manager' },
      LATER,
    )

    expect(first).toMatchObject({ text: 'First manager', stateRevision: 8 })
    expect(second).toBeNull()
    expect(double.current()).toMatchObject({ text: 'First manager', stateRevision: 8 })
  })

  it('rejects a language substitution on unchanged words, and keeps the row', async () => {
    const double = createDraftSaveDouble(AI_DRAFT_AT_7)

    await expect(
      double.saveDraft(AI_DRAFT_AT_7, { text: AI_WORDS, replyLanguageTag: 'de-DE' }),
    ).resolves.toBeNull()
    await expect(
      double.saveDraft(AI_DRAFT_AT_7, { text: AI_WORDS, replyLanguageTag: null }),
    ).resolves.toBeNull()
    expect(double.current()).toEqual(AI_DRAFT_AT_7)
  })

  it('rejects a voice or template substitution on unchanged words without a deliberate selection', async () => {
    const double = createDraftSaveDouble(AI_DRAFT_AT_7)

    await expect(
      double.saveDraft(AI_DRAFT_AT_7, { text: AI_WORDS, voiceDigest: 'other-voice' }),
    ).resolves.toBeNull()
    await expect(
      double.saveDraft(AI_DRAFT_AT_7, {
        text: AI_WORDS,
        templateLayer: 'property',
        templateRef: 'template-1',
        templateRevision: 3,
        templateWordingKey: 'warm',
      }),
    ).resolves.toBeNull()
    expect(double.current()).toEqual(AI_DRAFT_AT_7)
  })

  it('keeps the row when the same words carry the metadata it already has', async () => {
    const double = createDraftSaveDouble(AI_DRAFT_AT_7)

    const saved = await double.saveDraft(AI_DRAFT_AT_7, {
      text: AI_WORDS,
      replyLanguageTag: 'en-GB',
      voiceDigest: 'voice-digest-1',
      voiceChoices: { ...VOICE },
    })

    expect(saved).toEqual(AI_DRAFT_AT_7)
    expect(double.writes()).toBe(0)
  })

  it('writes a guarded template selection as its own path even when the words are equal', async () => {
    const double = createDraftSaveDouble(AI_DRAFT_AT_7)
    const guard = vi.fn()

    const saved = await double.saveDraft(
      AI_DRAFT_AT_7,
      {
        text: AI_WORDS,
        templateLayer: 'property',
        templateRef: 'template-1',
        templateRevision: 3,
        templateWordingKey: 'warm',
        voiceDigest: null,
        voiceChoices: null,
      },
      LATER,
      guard,
    )

    expect(saved).toEqual({
      ...makeReply({
        text: AI_WORDS,
        aiGenerated: false,
        stateRevision: 8,
        replyLanguageTag: 'en-GB',
        templateLayer: 'property',
        templateRef: 'template-1',
        templateRevision: 3,
        templateWordingKey: 'warm',
        voiceDigest: null,
        voiceChoices: null,
        updatedAt: LATER,
      }),
      unresolvedDetail: { blockId: 'contact-1', state: 'unresolved' },
    })
  })

  it('writes nothing to a reply that is waiting for approval or in publication', async () => {
    for (const reply of [
      makeReply({ status: 'pending_approval', stateRevision: 7 }),
      makeReply({
        status: 'approved',
        publicationState: 'authorized',
        publicationCycle: 1,
        stateRevision: 7,
      }),
    ]) {
      const double = createDraftSaveDouble(reply)
      await expect(double.saveDraft(reply, { text: 'Rewritten' })).resolves.toBeNull()
      expect(double.current()).toEqual(reply)
    }
  })

  it('adopts the first base it is given when it was built without a stored row', async () => {
    const double = createDraftSaveDouble()
    const draft = makeReply({ stateRevision: 7 })

    await expect(double.saveDraft(draft, { text: draft.text })).resolves.toEqual(draft)
    await expect(double.saveDraft(draft, { text: 'Edited' })).resolves.toMatchObject({
      text: 'Edited',
      stateRevision: 8,
    })
  })
})

describe('draftReply through the shared double', () => {
  const at = (stateRevision: number) => ({ id: REPLY_ID, stateRevision })

  it('walks same words, an unchanged reopen, a retried success and a real edit', async () => {
    const deps = depsWith(REJECTED_AI_AT_7)
    const save = draftReply(deps)

    const reopened = await save(
      { reviewId: REVIEW_ID, text: AI_WORDS, expectedReply: at(7) },
      MANAGER_CTX,
    )
    expect(reopened).toMatchObject({
      status: 'draft',
      stateRevision: 8,
      aiGenerated: true,
      rejectionReason: null,
    })

    // The acknowledgement was lost: the retry names revision 7 and is refused.
    await expect(
      save({ reviewId: REVIEW_ID, text: AI_WORDS, expectedReply: at(7) }, MANAGER_CTX),
    ).rejects.toMatchObject({ code: 'invalid_transition' })

    const again = await save(
      { reviewId: REVIEW_ID, text: AI_WORDS, expectedReply: at(8) },
      MANAGER_CTX,
    )
    expect(again).toMatchObject({ status: 'draft', stateRevision: 8, aiGenerated: true })

    const edited = await save(
      { reviewId: REVIEW_ID, text: 'Typed by the manager', expectedReply: at(8) },
      MANAGER_CTX,
    )
    expect(edited).toMatchObject({
      text: 'Typed by the manager',
      stateRevision: 9,
      aiGenerated: false,
      unresolvedDetail: { blockId: 'contact-1', state: 'unresolved' },
    })
  })

  it('lets one of two saves from the same base win and refuses the other', async () => {
    const deps = depsWith(AI_DRAFT_AT_7)
    const save = draftReply(deps)

    const results = await Promise.allSettled([
      save({ reviewId: REVIEW_ID, text: 'First manager' }, MANAGER_CTX),
      save({ reviewId: REVIEW_ID, text: 'Second manager' }, MANAGER_CTX),
    ])

    expect(results.map((result) => result.status).sort()).toEqual([
      'fulfilled',
      'rejected',
    ])
    const refused = results.find((result) => result.status === 'rejected')
    expect((refused as PromiseRejectedResult).reason).toMatchObject({
      code: 'invalid_transition',
    })
    const stored = await deps.replyRepo.findInternalByReviewId(
      REVIEW_ID,
      MANAGER_CTX.organizationId,
    )
    expect(stored).toMatchObject({ stateRevision: 8, aiGenerated: false })
  })

  it('keeps a stored reply on a same-words save at its own time', async () => {
    const deps = depsWith(AI_DRAFT_AT_7)

    const saved = await draftReply(deps)(
      { reviewId: REVIEW_ID, text: AI_WORDS },
      MANAGER_CTX,
    )

    expect(saved).toMatchObject({ stateRevision: 7, aiGenerated: true, updatedAt: NOW })
  })
})

// ── The same decision in the hand-written workflow ────────────────────
//
// The oracle (domain/reply-workflow-oracle.test-fixtures.ts) states the save
// decision independently of production; the generated histories hold
// production to it (domain/reply-workflow.property.test.ts and the PostgreSQL
// model test). Here its account of the same words is pinned by hand.

describe('the hand-written workflow of a draft save', () => {
  const CURRENT: CommandEvidence = {
    provablyNeverSent: false,
    aiBindingCurrent: true,
    aiInputsCurrent: true,
    textClaimedBefore: false,
    stored: { id: 'reply-1', revision: 7 },
  }
  const STALE: CommandEvidence = { ...CURRENT, aiBindingCurrent: false }
  const SAME_WORDS = ['Thank you', '  Thank you', 'Thank you\n', '\tThank you  ']
  const unsubmitted: OracleReply[] = (['draft', 'rejected'] as const).flatMap((status) =>
    ([null, 'cancelled'] as const).flatMap((publication) =>
      (['human', 'ai_assisted'] as const).map((authorship) => ({
        status,
        publication,
        lastFailure: null,
        cycle: publication === null ? 0 : 1,
        attempts: 0,
        text: 'Thank you',
        authorship,
      })),
    ),
  )

  it('compares manager wording on draft saves and edits to published replies', () => {
    expect(
      Object.fromEntries(
        (
          [
            'save_draft',
            'submit',
            'approve',
            'reject',
            'retry_publication',
            'edit_published',
            'delete',
          ] as const
        ).map((command) => [command, aiTextRuleOf(command)]),
      ),
    ).toEqual({
      save_draft: 'compare_draft',
      submit: 'needs_current_binding',
      approve: 'needs_current_binding',
      reject: 'unaffected',
      retry_publication: 'unaffected',
      edit_published: 'compare_published',
      delete: 'unaffected',
    })
  })

  it('requires the current adoption to republish the same words after removal', () => {
    for (const text of SAME_WORDS)
      expect(publishedTextRule('Thank you', text)).toBe('needs_current_binding')
    expect(publishedTextRule('Thank you', 'Thank you for visiting')).toBe('ends_adoption')
  })

  it('changes nothing when a draft is saved with the same words, whatever its authorship or binding', () => {
    for (const reply of unsubmitted.filter((state) => state.status === 'draft')) {
      for (const text of SAME_WORDS) {
        for (const evidence of [CURRENT, STALE]) {
          expect(managerVerdict(reply, { kind: 'draft', text }, evidence)).toEqual({
            accepted: true,
            next: reply,
          })
        }
      }
    }
  })

  it('reopens unchanged rejected text as a draft with its stored words and authorship', () => {
    for (const reply of unsubmitted.filter((state) => state.status === 'rejected')) {
      for (const text of SAME_WORDS) {
        expect(managerVerdict(reply, { kind: 'draft', text }, STALE)).toEqual({
          accepted: true,
          next: {
            status: 'draft',
            publication: reply.publication,
            lastFailure: null,
            cycle: reply.cycle,
            attempts: 0,
            text: 'Thank you',
            authorship: reply.authorship,
          },
        })
      }
    }
  })

  it('keeps reopened stale AI text from advancing until a manager writes other words', () => {
    const rejected = unsubmitted.find(
      (state) =>
        state.status === 'rejected' &&
        state.publication === null &&
        state.authorship === 'ai_assisted',
    )!
    const reopened = managerVerdict(rejected, { kind: 'draft', text: 'Thank you' }, STALE)
    if (!reopened.accepted || reopened.next === null) throw new Error('not reopened')
    expect(managerVerdict(reopened.next, { kind: 'submit' }, STALE)).toEqual({
      accepted: false,
      code: 'ai_suggestion_stale',
    })
    const edited = managerVerdict(
      reopened.next,
      { kind: 'draft', text: 'Thanks!' },
      STALE,
    )
    if (!edited.accepted || edited.next === null) throw new Error('not edited')
    expect(edited.next).toEqual({
      status: 'draft',
      publication: null,
      lastFailure: null,
      cycle: 0,
      attempts: 0,
      text: 'Thanks!',
      authorship: 'human',
    })
    expect(managerVerdict(edited.next, { kind: 'submit' }, STALE)).toMatchObject({
      accepted: true,
      next: { status: 'pending_approval', authorship: 'human' },
    })
  })

  it('makes other words the manager’s, and keeps them as typed', () => {
    for (const reply of unsubmitted) {
      expect(
        managerVerdict(reply, { kind: 'draft', text: ' Thanks! ' }, CURRENT),
      ).toEqual({
        accepted: true,
        next: { ...reply, status: 'draft', text: ' Thanks! ', authorship: 'human' },
      })
    }
  })

  it('adopts a suggestion as its own path even over the same words', () => {
    for (const reply of unsubmitted.filter((state) => state.authorship === 'human')) {
      expect(
        managerVerdict(reply, { kind: 'adopt_ai', text: reply.text }, CURRENT),
      ).toMatchObject({
        accepted: true,
        next: { status: 'draft', authorship: 'ai_assisted' },
      })
    }
  })
})
