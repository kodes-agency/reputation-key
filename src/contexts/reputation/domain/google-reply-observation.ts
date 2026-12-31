import { sha256Hex } from '#/shared/domain/sha256'
import {
  GOOGLE_REPLY_NORMALIZATION_VERSION,
  googleReplyTextDigest,
  normalizeGoogleReplyText,
} from '#/shared/domain/google-reply-text'
import type { ReplyId } from '#/shared/domain/ids'

export {
  GOOGLE_REPLY_NORMALIZATION_VERSION,
  googleReplyTextDigest,
  normalizeGoogleReplyText,
} from '#/shared/domain/google-reply-text'

/**
 * Frozen normalization used to compare manager-authorized text with the
 * provider's current reply. Changing these rules requires a new version; old
 * attempt and observation evidence must remain interpretable.
 */
export type GoogleReplyObservationInputIdentity = Readonly<{
  organizationId: string
  propertyId: string
  reviewId: string
  sourceEpoch: number
  materialReviewRevision: number
  source: 'provider_snapshot' | 'targeted_reconciliation'
  observedText: string | null
  providerUpdatedAt: Date | null
  publicationTarget?: Readonly<{
    replyId: string
    publicationCycle: number
    attemptNumber: number
  }>
}>

/** Content-free replay binding for an observation command. Local receipt and
 * expiry clocks are intentionally excluded: replaying the same provider fact
 * may happen later, but changing its scope/content/provider timestamp may not
 * reuse the idempotency key. */
export function googleReplyObservationInputDigest(
  input: GoogleReplyObservationInputIdentity,
): string {
  return sha256Hex(
    [
      'google-reply-observation-input-v1',
      input.organizationId,
      input.propertyId,
      input.reviewId,
      String(input.sourceEpoch),
      String(input.materialReviewRevision),
      input.source,
      input.observedText === null
        ? 'absent'
        : `live:${googleReplyTextDigest(input.observedText)}`,
      input.providerUpdatedAt?.toISOString() ?? 'provider-time-absent',
      input.publicationTarget
        ? `target:${input.publicationTarget.replyId}:${String(input.publicationTarget.publicationCycle)}:${String(input.publicationTarget.attemptNumber)}`
        : 'target:none',
    ].join('\0'),
  )
}

export function compareObservedGoogleReply(desired: string, observed: string) {
  const desiredDigest = googleReplyTextDigest(desired)
  const observedDigest = googleReplyTextDigest(observed)
  return Object.freeze({
    matches: desiredDigest === observedDigest,
    normalizationVersion: GOOGLE_REPLY_NORMALIZATION_VERSION,
    desiredDigest,
    observedDigest,
  })
}

export type PreviousGoogleReplyObservation = Readonly<{
  state: 'live' | 'absent'
  normalizedDigest: string | null
  sourceEpoch: number
  materialReviewRevision: number
  /** The returning Review's erased head recorded an actual Google reply deletion. */
  erasedDeletion?: boolean
}>

export type GoogleReplyPublicationCandidate = Readonly<{
  replyId: ReplyId
  publicationCycle: number
  attemptNumber: number
  sourceEpoch: number
  materialReviewRevision: number
  expectedReplyDigest: string
  /**
   * The Reply text this attempt is believed to carry, or null when unknown. It
   * is trusted only when it digests to `expectedReplyDigest`; it never confirms
   * anything, it only recognises a whitespace-reformatted echo.
   */
  expectedReplyText: string | null
  /**
   * The google-reply-v1 digest of the text RepKey last confirmed on Google for
   * this Reply, in an earlier cycle; null when it has confirmed none (a first
   * reply) or the attempt is no longer in flight. An edit-and-republish is
   * written over that text.
   */
  earlierConfirmedDigest: string | null
  outcome:
    | 'sending'
    | 'provider_outcome_pending'
    | 'retryable_failure'
    | 'ambiguous'
    | 'terminal_rejection'
    | 'confirmed'
    | 'superseded'
}>

type DecideGoogleReplyObservationInput = Readonly<{
  sourceEpoch: number
  materialReviewRevision: number
  observedText: string | null
  previous: PreviousGoogleReplyObservation | null
  candidate: GoogleReplyPublicationCandidate | null
}>

const CONFIRMABLE_ATTEMPT_OUTCOMES: ReadonlySet<
  GoogleReplyPublicationCandidate['outcome']
> = new Set(['sending', 'provider_outcome_pending', 'ambiguous'])

/** Whether an attempt's outcome is still open: a provider read may yet confirm
 * it, or find another reply in its place. */
export const isOpenAttemptOutcome = (outcome: string): boolean =>
  (CONFIRMABLE_ATTEMPT_OUTCOMES as ReadonlySet<string>).has(outcome)

type ObservedGoogleReplyState = Readonly<{
  state: 'live' | 'absent'
  normalizedText: string | null
  normalizedDigest: string | null
}>

/** Absent provider text has no normalization; live text is normalized once and
 * digested under the frozen normalization version. */
function describeObservedText(observedText: string | null): ObservedGoogleReplyState {
  if (observedText === null) {
    return { state: 'absent', normalizedText: null, normalizedDigest: null }
  }
  return {
    state: 'live',
    normalizedText: normalizeGoogleReplyText(observedText),
    normalizedDigest: googleReplyTextDigest(observedText),
  }
}

type ObservationScope = Readonly<{ sourceEpoch: number; materialReviewRevision: number }>

/**
 * The guest edited an answered Review and Google still shows the reply that
 * answered the earlier revision, word for word. A reply written for revision N
 * does not answer revision N+1, so that text is carried over, not added: it
 * must not resolve as a current live reply, which would close the Inbox cycle
 * the edit reopened. Only a head from the SAME source epoch can witness this.
 * A source-epoch carry (Archive/Restore, relink) also advances the revision
 * without any guest edit, and Inbox carries its head on that observation.
 */
function isReplyCarriedOverFromEarlierRevision(
  observed: ObservedGoogleReplyState,
  previous: PreviousGoogleReplyObservation | null,
  scope: ObservationScope,
): boolean {
  return (
    previous !== null &&
    previous.state === 'live' &&
    observed.state === 'live' &&
    previous.sourceEpoch === scope.sourceEpoch &&
    previous.materialReviewRevision < scope.materialReviewRevision &&
    previous.normalizedDigest === observed.normalizedDigest
  )
}

/** Material change against the previous head. A head recorded under a different
 * source scope cannot witness an edit or a deletion, so live text there reads as
 * newly added and absence as no change — except the answered reply a guest
 * edit carried over unchanged, which is no change at all. */
function decideObservationChange(
  observed: ObservedGoogleReplyState,
  previous: PreviousGoogleReplyObservation | null,
  scope: ObservationScope,
): 'added' | 'deleted' | 'edited' | 'unchanged' {
  if (isReplyCarriedOverFromEarlierRevision(observed, previous, scope)) {
    return 'unchanged'
  }
  const outOfScope =
    previous === null ||
    previous.sourceEpoch !== scope.sourceEpoch ||
    previous.materialReviewRevision !== scope.materialReviewRevision
  if (outOfScope) return observed.state === 'live' ? 'added' : 'unchanged'
  // Replacing an erased head invalidates its pending delivery. Carry the
  // deletion to the new head only while the same answer remains absent.
  if (
    observed.state === 'absent' &&
    (previous.state === 'live' || previous.erasedDeletion)
  )
    return 'deleted'
  if (previous.state === 'absent' && observed.state === 'live') return 'added'
  if (
    observed.state === 'live' &&
    previous.normalizedDigest !== observed.normalizedDigest
  ) {
    return 'edited'
  }
  return 'unchanged'
}

/** A RepKey attempt is still attributable only while it belongs to the observed
 * source scope and has not yet reached a settled outcome. */
function isConfirmableCurrentAttempt(
  candidate: GoogleReplyPublicationCandidate,
  scope: ObservationScope,
): boolean {
  return (
    candidate.sourceEpoch === scope.sourceEpoch &&
    candidate.materialReviewRevision === scope.materialReviewRevision &&
    CONFIRMABLE_ATTEMPT_OUTCOMES.has(candidate.outcome)
  )
}

/** Every run of Unicode whitespace becomes one space, then the ends are trimmed. */
function collapseWhitespace(text: string): string {
  return normalizeGoogleReplyText(text).replace(/\s+/gu, ' ').trim()
}

/**
 * Live text that is not the attempt's exact text (google-reply-v1 digests
 * differ) yet equals it once whitespace is collapsed: Google echoing RepKey's
 * reply with blank lines or trailing spaces reformatted. That is neither proof
 * of RepKey's write nor another author's reply, so it must not confirm and must
 * not supersede. The expected text is honoured only when it digests to the
 * attempt's own digest, so an edited Reply cannot borrow an old attempt.
 */
function isWhitespaceOnlyDifference(
  candidate: GoogleReplyPublicationCandidate,
  observedText: string,
): boolean {
  const expected = candidate.expectedReplyText
  if (expected === null) return false
  if (googleReplyTextDigest(expected) !== candidate.expectedReplyDigest) return false
  return collapseWhitespace(expected) === collapseWhitespace(observedText)
}

/**
 * An edit-and-republish whose echo has not arrived. Google shows what the head
 * already holds, and that text is the one RepKey itself last confirmed for
 * this Reply: its own earlier publication, the reply the edit was written
 * over. A read taken before the write landed looks exactly like this, and so
 * does one Google answers before its read path has caught up with a write it
 * accepted. So it is no competing reply and no evidence about the attempt, as
 * an absent reply is none about a first reply (Review CONTEXT, Invariant 9).
 * Only a head recorded for the same source scope can say nothing changed.
 */
function showsEarlierPublicationUnchanged(
  candidate: GoogleReplyPublicationCandidate,
  observed: ObservedGoogleReplyState,
  previous: PreviousGoogleReplyObservation | null,
  scope: ObservationScope,
): boolean {
  return (
    candidate.earlierConfirmedDigest !== null &&
    candidate.earlierConfirmedDigest === observed.normalizedDigest &&
    previous !== null &&
    previous.state === 'live' &&
    previous.normalizedDigest === observed.normalizedDigest &&
    previous.sourceEpoch === scope.sourceEpoch &&
    previous.materialReviewRevision === scope.materialReviewRevision
  )
}

/** Pure authority for material provider-reply changes and RepKey attribution. */
export function decideGoogleReplyObservation(input: DecideGoogleReplyObservationInput) {
  const observed = describeObservedText(input.observedText)
  const { state, normalizedText, normalizedDigest } = observed
  const change = decideObservationChange(observed, input.previous, input)

  const candidate = input.candidate
  const currentCandidate =
    candidate !== null && isConfirmableCurrentAttempt(candidate, input)
  const exactCurrentCandidate =
    state === 'live' &&
    candidate !== null &&
    currentCandidate &&
    candidate.expectedReplyDigest === normalizedDigest

  if (exactCurrentCandidate) {
    return Object.freeze({
      state,
      change,
      resolution: 'confirmed_on_google' as const,
      provenance: 'repkey_confirmed' as const,
      normalizedText,
      normalizedDigest,
      matchedReplyId: candidate.replyId,
      matchedPublicationCycle: candidate.publicationCycle,
      matchedAttemptNumber: candidate.attemptNumber,
    })
  }

  if (state === 'absent') {
    return Object.freeze({
      state,
      change,
      resolution: change === 'deleted' ? ('absent' as const) : ('unchanged' as const),
      provenance: 'none' as const,
      normalizedText,
      normalizedDigest,
      matchedReplyId: null,
      matchedPublicationCycle: null,
      matchedAttemptNumber: null,
    })
  }

  // Never stored: the read restates the head, so the store appends no row,
  // records no fact and leaves the head as it was. The text is RepKey's own;
  // the matched fields stay empty because they name the attempt an
  // observation confirms, and this one confirms none. Asked before the
  // whitespace rule below: an edit that changes only spacing or line breaks
  // equals the earlier text once collapsed, and the earlier text is then the
  // earlier publication, digest for digest, not an echo of the edit to record.
  if (
    candidate !== null &&
    currentCandidate &&
    showsEarlierPublicationUnchanged(candidate, observed, input.previous, input)
  ) {
    return Object.freeze({
      state,
      change,
      resolution: 'earlier_publication_live' as const,
      provenance: 'repkey_confirmed' as const,
      normalizedText,
      normalizedDigest,
      matchedReplyId: null,
      matchedPublicationCycle: null,
      matchedAttemptNumber: null,
    })
  }

  // The only resolution the observation check constraints allow for live text
  // that neither confirms nor closes the handling target is `diverged`
  // (review.schema.ts google_reply_observations_semantics_valid); the store
  // supersedes only on `external_current_live`, and the Inbox closes a cycle
  // only on `confirmed_on_google` / `external_current_live`.
  if (
    candidate !== null &&
    currentCandidate &&
    input.observedText !== null &&
    isWhitespaceOnlyDifference(candidate, input.observedText)
  ) {
    return Object.freeze({
      state,
      change,
      resolution: 'diverged' as const,
      provenance: 'external_or_unknown' as const,
      normalizedText,
      normalizedDigest,
      matchedReplyId: null,
      matchedPublicationCycle: null,
      matchedAttemptNumber: null,
    })
  }

  if (currentCandidate) {
    return Object.freeze({
      state,
      change,
      resolution: 'external_current_live' as const,
      provenance: 'external_or_unknown' as const,
      normalizedText,
      normalizedDigest,
      matchedReplyId: null,
      matchedPublicationCycle: null,
      matchedAttemptNumber: null,
    })
  }

  const resolution =
    change === 'unchanged' ? ('unchanged' as const) : ('external_current_live' as const)
  return Object.freeze({
    state,
    change,
    resolution,
    provenance: 'external_or_unknown' as const,
    normalizedText,
    normalizedDigest,
    matchedReplyId: null,
    matchedPublicationCycle: null,
    matchedAttemptNumber: null,
  })
}

/**
 * A decision the observation store records as a row and a head. The one it
 * never records is `earlier_publication_live`: that read restates the head.
 */
export type RecordedGoogleReplyObservationDecision = Exclude<
  ReturnType<typeof decideGoogleReplyObservation>,
  Readonly<{ resolution: 'earlier_publication_live' }>
>
