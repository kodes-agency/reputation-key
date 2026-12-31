import { describe, expect, it } from 'vitest'
import { replyId } from '#/shared/domain/ids'
import {
  GOOGLE_REPLY_NORMALIZATION_VERSION,
  compareObservedGoogleReply,
  decideGoogleReplyObservation,
  normalizeGoogleReplyText,
  type GoogleReplyPublicationCandidate,
} from './google-reply-observation'

describe('Google reply observation normalization', () => {
  it('pins the comparison contract to an explicit version', () => {
    expect(GOOGLE_REPLY_NORMALIZATION_VERSION).toBe('google-reply-v1')
  })

  it('normalizes Unicode composition, line endings, and only outer whitespace', () => {
    expect(normalizeGoogleReplyText('  Cafe\u0301\r\nThank  you!  ')).toBe(
      'Caf\u00e9\nThank  you!',
    )
  })

  it('requires exact equality after the versioned normalization', () => {
    expect(compareObservedGoogleReply('Thanks!\r\n', ' Thanks!\n ')).toMatchObject({
      matches: true,
      normalizationVersion: 'google-reply-v1',
    })
    expect(compareObservedGoogleReply('Thank you!', 'Thanks!')).toMatchObject({
      matches: false,
      normalizationVersion: 'google-reply-v1',
    })
  })
})

describe('Google reply observation decision', () => {
  const scope = { sourceEpoch: 2, materialReviewRevision: 4 }
  const candidate = {
    replyId: replyId('reply-1'),
    publicationCycle: 3,
    attemptNumber: 1,
    sourceEpoch: 2,
    materialReviewRevision: 4,
    expectedReplyDigest: '',
    expectedReplyText: null,
    earlierConfirmedDigest: null,
    outcome: 'provider_outcome_pending' as const,
  }

  it('confirms only the exact current attempted text with every scope fence current', () => {
    const expectedReplyDigest = compareObservedGoogleReply(
      'Thank you!',
      'Thank you!',
    ).desiredDigest
    const decision = decideGoogleReplyObservation({
      ...scope,
      observedText: ' Thank you!\r\n',
      previous: null,
      candidate: { ...candidate, expectedReplyDigest },
    })

    expect(decision).toMatchObject({
      state: 'live',
      change: 'added',
      resolution: 'confirmed_on_google',
      provenance: 'repkey_confirmed',
      matchedReplyId: 'reply-1',
      matchedPublicationCycle: 3,
      matchedAttemptNumber: 1,
    })
  })

  it('closes a different current live reply as external without confirming the attempt', () => {
    const expectedReplyDigest = compareObservedGoogleReply(
      'Thank you!',
      'Thank you!',
    ).desiredDigest
    expect(
      decideGoogleReplyObservation({
        ...scope,
        observedText: 'Different',
        previous: null,
        candidate: { ...candidate, expectedReplyDigest },
      }),
    ).toMatchObject({
      change: 'added',
      resolution: 'external_current_live',
      provenance: 'external_or_unknown',
      matchedReplyId: null,
      matchedPublicationCycle: null,
      matchedAttemptNumber: null,
    })
  })

  it('treats an unchanged live head as external to a newer mismatched attempt', () => {
    const externalDigest = compareObservedGoogleReply(
      'External reply',
      'External reply',
    ).observedDigest
    const expectedReplyDigest = compareObservedGoogleReply(
      'Manager reply',
      'Manager reply',
    ).desiredDigest

    expect(
      decideGoogleReplyObservation({
        ...scope,
        observedText: 'External reply',
        previous: {
          state: 'live',
          normalizedDigest: externalDigest,
          ...scope,
        },
        candidate: { ...candidate, expectedReplyDigest },
      }),
    ).toMatchObject({
      change: 'unchanged',
      resolution: 'external_current_live',
      provenance: 'external_or_unknown',
      matchedReplyId: null,
    })
  })

  // An edit-and-republish is written over the reply RepKey published before.
  // Until Google shows the edit, a read answers with that earlier reply: a
  // read taken before the write landed, or one Google serves before its read
  // path has caught up. It is RepKey's own text, not another author's, and it
  // says nothing about the edit, as an absent reply says nothing about a
  // first one.
  describe('the earlier publication of a reply whose edit is in flight', () => {
    const digest = (text: string) => compareObservedGoogleReply(text, text).observedDigest
    const EARLIER = 'Thanks!'
    const EDIT = 'Thank you, Anna!'
    const earlierIsTheHead = {
      state: 'live' as const,
      normalizedDigest: digest(EARLIER),
      ...scope,
    }
    const edit = {
      ...candidate,
      expectedReplyDigest: digest(EDIT),
      expectedReplyText: EDIT,
      earlierConfirmedDigest: digest(EARLIER),
    }

    it.each([
      ['an edit on the wire', 'sending'],
      ['an edit Google accepted', 'provider_outcome_pending'],
      ['an edit of unknown outcome', 'ambiguous'],
    ] as const)(
      'decides nothing about %s while Google still shows it',
      (_label, outcome) => {
        expect(
          decideGoogleReplyObservation({
            ...scope,
            observedText: ` ${EARLIER}\r\n`,
            previous: earlierIsTheHead,
            candidate: { ...edit, outcome },
          }),
        ).toMatchObject({
          state: 'live',
          change: 'unchanged',
          resolution: 'earlier_publication_live',
          matchedReplyId: null,
          matchedPublicationCycle: null,
          matchedAttemptNumber: null,
        })
      },
    )

    it('confirms the edit once Google shows it', () => {
      expect(
        decideGoogleReplyObservation({
          ...scope,
          observedText: EDIT,
          previous: earlierIsTheHead,
          candidate: edit,
        }),
      ).toMatchObject({ change: 'edited', resolution: 'confirmed_on_google' })
    })

    it('still closes a reply that is neither the edit nor the earlier one as external', () => {
      expect(
        decideGoogleReplyObservation({
          ...scope,
          observedText: 'Someone else answered on Google.',
          previous: earlierIsTheHead,
          candidate: edit,
        }),
      ).toMatchObject({ change: 'edited', resolution: 'external_current_live' })
    })

    it('still closes an unchanged head RepKey never confirmed for this reply as external', () => {
      expect(
        decideGoogleReplyObservation({
          ...scope,
          observedText: EARLIER,
          previous: earlierIsTheHead,
          candidate: { ...edit, earlierConfirmedDigest: null },
        }),
      ).toMatchObject({ change: 'unchanged', resolution: 'external_current_live' })
      expect(
        decideGoogleReplyObservation({
          ...scope,
          observedText: EARLIER,
          previous: earlierIsTheHead,
          candidate: { ...edit, earlierConfirmedDigest: digest('Another reply') },
        }),
      ).toMatchObject({ change: 'unchanged', resolution: 'external_current_live' })
    })

    it('does not read the earlier text as "nothing changed" when the head does not hold it', () => {
      // The head says Google showed no reply, or a head from another source
      // scope cannot witness one: the earlier text is then a change to record.
      const absentHead = { ...earlierIsTheHead, state: 'absent' as const }
      for (const previous of [
        { ...absentHead, normalizedDigest: null },
        { ...earlierIsTheHead, sourceEpoch: scope.sourceEpoch - 1 },
        null,
      ]) {
        expect(
          decideGoogleReplyObservation({
            ...scope,
            observedText: EARLIER,
            previous,
            candidate: edit,
          }),
        ).toMatchObject({ change: 'added', resolution: 'external_current_live' })
      }
    })

    it('does not shield an attempt that is no longer in flight', () => {
      expect(
        decideGoogleReplyObservation({
          ...scope,
          observedText: EARLIER,
          previous: earlierIsTheHead,
          candidate: { ...edit, outcome: 'superseded' },
        }),
      ).toMatchObject({ change: 'unchanged', resolution: 'unchanged' })
    })

    // An edit may change nothing but spacing or line breaks. Collapsed, the
    // earlier reply then equals the edit, which is also how a reformatted echo
    // of the edit looks (D6, below). But it is the text the head already
    // holds and RepKey confirmed, digest for digest: the earlier publication.
    // Read as an echo it would be recorded, and the Inbox would show the
    // manager their own earlier reply as one RepKey did not write.
    describe('when the edit changes only whitespace', () => {
      const ONE_LINE = 'Thank you, Anna! We hope to see you again.'
      const TWO_PARAGRAPHS = 'Thank you, Anna!\n\nWe hope to see you again.'
      const oneLineIsTheHead = { ...earlierIsTheHead, normalizedDigest: digest(ONE_LINE) }
      const reflowed = {
        ...candidate,
        expectedReplyDigest: digest(TWO_PARAGRAPHS),
        expectedReplyText: TWO_PARAGRAPHS,
        earlierConfirmedDigest: digest(ONE_LINE),
      }

      it('reads the earlier text as the earlier publication, not as an echo of the edit', () => {
        expect(digest(ONE_LINE)).not.toBe(digest(TWO_PARAGRAPHS))
        expect(
          decideGoogleReplyObservation({
            ...scope,
            observedText: ONE_LINE,
            previous: oneLineIsTheHead,
            candidate: reflowed,
          }),
        ).toMatchObject({
          change: 'unchanged',
          resolution: 'earlier_publication_live',
          matchedReplyId: null,
        })
      })

      it('still reads any other spacing of the edit as its reformatted echo', () => {
        expect(
          decideGoogleReplyObservation({
            ...scope,
            observedText: 'Thank you, Anna!\nWe hope to see you again.',
            previous: oneLineIsTheHead,
            candidate: reflowed,
          }),
        ).toMatchObject({ change: 'edited', resolution: 'diverged' })
      })

      it('confirms the edit once Google shows it exactly', () => {
        expect(
          decideGoogleReplyObservation({
            ...scope,
            observedText: TWO_PARAGRAPHS,
            previous: oneLineIsTheHead,
            candidate: reflowed,
          }),
        ).toMatchObject({ change: 'edited', resolution: 'confirmed_on_google' })
      })
    })
  })

  const staleCandidates: ReadonlyArray<
    readonly [string, GoogleReplyPublicationCandidate]
  > = [
    ['source epoch', { ...candidate, sourceEpoch: 1 }],
    ['material revision', { ...candidate, materialReviewRevision: 3 }],
    ['attempt outcome', { ...candidate, outcome: 'retryable_failure' }],
  ]

  it.each(staleCandidates)(
    'does not attribute a provider reply when the %s fence differs',
    (_name, staleCandidate) => {
      const expectedReplyDigest = compareObservedGoogleReply(
        'Thank you!',
        'Thank you!',
      ).desiredDigest
      const decision = decideGoogleReplyObservation({
        ...scope,
        observedText: 'Thank you!',
        previous: null,
        candidate: { ...staleCandidate, expectedReplyDigest },
      })

      expect(decision.resolution).toBe('external_current_live')
      expect(decision.provenance).toBe('external_or_unknown')
      expect(decision.matchedReplyId).toBeNull()
    },
  )

  it('preserves a deletion only for fresh absence on the same restored review revision', () => {
    const previous = {
      ...scope,
      state: 'absent' as const,
      normalizedDigest: null,
      erasedDeletion: true,
    }
    const input = { ...scope, previous, observedText: null, candidate: null }
    expect(decideGoogleReplyObservation(input)).toMatchObject({
      change: 'deleted',
      resolution: 'absent',
      matchedReplyId: null,
    })
    for (const other of [
      { ...input, previous: { ...previous, erasedDeletion: false } },
      { ...input, sourceEpoch: scope.sourceEpoch + 1 },
      { ...input, materialReviewRevision: scope.materialReviewRevision + 1 },
    ]) {
      expect(decideGoogleReplyObservation(other)).toMatchObject({
        change: 'unchanged',
        resolution: 'unchanged',
      })
    }
    expect(
      decideGoogleReplyObservation({ ...input, observedText: 'A new reply' }),
    ).toMatchObject({
      change: 'added',
      resolution: 'external_current_live',
    })
  })

  it('classifies live edit and deletion against the current observation head', () => {
    const previous = {
      state: 'live' as const,
      normalizedDigest: compareObservedGoogleReply('Old reply', 'Old reply')
        .observedDigest,
      sourceEpoch: 2,
      materialReviewRevision: 4,
    }
    expect(
      decideGoogleReplyObservation({
        ...scope,
        observedText: 'Edited reply',
        previous,
        candidate: null,
      }),
    ).toMatchObject({
      change: 'edited',
      resolution: 'external_current_live',
      provenance: 'external_or_unknown',
    })
    expect(
      decideGoogleReplyObservation({
        ...scope,
        observedText: null,
        previous,
        candidate: null,
      }),
    ).toMatchObject({ change: 'deleted', resolution: 'absent', state: 'absent' })
  })

  // D6: Google may hand back the reply RepKey sent with its blank lines or
  // trailing spaces reformatted. That is not proof of RepKey's exact write (only
  // the google-reply-v1 digest is), and it is not another author's reply either,
  // so it must neither confirm nor fence off the in-flight attempt.
  describe('whitespace-only difference from the in-flight attempt', () => {
    const sent = 'Thank you, Maria!\n\nWe hope to see you again.'
    const expected = {
      ...candidate,
      expectedReplyDigest: compareObservedGoogleReply(sent, sent).desiredDigest,
      expectedReplyText: sent,
    }
    const reformatted = [
      ['doubled blank lines', 'Thank you, Maria!\n\n\n\nWe hope to see you again.'],
      ['trailing spaces on a line', 'Thank you, Maria!   \n\nWe hope to see you again.'],
      [
        'a no-break space for a space',
        'Thank you,\u00a0Maria!\n\nWe hope to see you again.',
      ],
      ['one line break for two', 'Thank you, Maria!\nWe hope to see you again.'],
    ] as const

    it.each(reformatted)(
      'neither confirms nor supersedes on %s',
      (_label, observedText) => {
        const decision = decideGoogleReplyObservation({
          ...scope,
          observedText,
          previous: null,
          candidate: expected,
        })

        expect(decision).toMatchObject({
          state: 'live',
          change: 'added',
          resolution: 'diverged',
          provenance: 'external_or_unknown',
          matchedReplyId: null,
          matchedPublicationCycle: null,
          matchedAttemptNumber: null,
        })
      },
    )

    it('holds when the reformatted reply is already the unchanged head', () => {
      const observedText = 'Thank you, Maria!\n\n\n\nWe hope to see you again.'
      const decision = decideGoogleReplyObservation({
        ...scope,
        observedText,
        previous: {
          state: 'live',
          normalizedDigest: compareObservedGoogleReply(observedText, observedText)
            .observedDigest,
          ...scope,
        },
        candidate: expected,
      })

      expect(decision).toMatchObject({ change: 'unchanged', resolution: 'diverged' })
    })

    it('still confirms the exact text', () => {
      expect(
        decideGoogleReplyObservation({
          ...scope,
          observedText: `  ${sent}\r\n`,
          previous: null,
          candidate: expected,
        }).resolution,
      ).toBe('confirmed_on_google')
    })

    it('still closes a genuinely different reply as external', () => {
      expect(
        decideGoogleReplyObservation({
          ...scope,
          observedText: 'Thank you, Maria! We hope to see you soon.',
          previous: null,
          candidate: expected,
        }),
      ).toMatchObject({ resolution: 'external_current_live', matchedReplyId: null })
    })

    it('ignores expected text that is not the text the attempt digested', () => {
      expect(
        decideGoogleReplyObservation({
          ...scope,
          observedText: 'Edited after the attempt  \n\nstarted.',
          previous: null,
          candidate: {
            ...expected,
            expectedReplyText: 'Edited after the attempt started.',
          },
        }).resolution,
      ).toBe('external_current_live')
    })

    it('does not shield an attempt that is no longer in flight', () => {
      expect(
        decideGoogleReplyObservation({
          ...scope,
          observedText: 'Thank you, Maria!\n\n\n\nWe hope to see you again.',
          previous: null,
          candidate: { ...expected, outcome: 'retryable_failure' },
        }).resolution,
      ).toBe('external_current_live')
    })
  })
})
