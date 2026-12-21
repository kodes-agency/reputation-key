import { replyCommentProblem } from '#/shared/google-provider-control/reply-comment'
import { checkReplyText } from '#/shared/reply-library/reply-checks'
import { BUILTIN_REPLY_VOICE, resolveVoice } from '#/shared/reply-library/reply-voice'
import {
  mapReplyLanguageMetadata,
  parseCanonicalReplyLanguageTag,
} from '#/shared/reply-language-catalogue'
import type { Reply, Review } from '../domain/review-types'
import type { DeliveryFacts, InternalReply } from './reply-delivery-snapshot.server'
import { isReviewError, reviewError } from '../domain/review-errors'
import { assertReplySlotsFilled, replyTextProblemMessage } from '../domain/review-rules'
import type { ReplyLibraryRepository } from '../library/reply-library-repository.port.server'

/** The same byte and character rules the Google reply route enforces. */
export function assertReplyTextSendable(text: string): void {
  const problem = replyCommentProblem(text)
  if (problem !== null)
    throw reviewError('invalid_reply', replyTextProblemMessage(problem))
}

/** Final content rules at the locked boundary. Network or database failures
 * must remain distinguishable from a verified problem with the words. */
export function replyContentAllowed(
  facts: DeliveryFacts,
  reply: Pick<InternalReply, 'text' | 'replyLanguageTag'>,
) {
  try {
    assertReplyTextSendable(reply.text)
    assertReplySlotsFilled(reply.text)
  } catch (error) {
    if (isReviewError(error) && error.code === 'invalid_reply') return false
    throw error
  }
  const mapped = mapReplyLanguageMetadata(facts.reviewLanguage)
  const languageGroup =
    (reply.replyLanguageTag
      ? parseCanonicalReplyLanguageTag(reply.replyLanguageTag)?.templateGroup
      : undefined) ??
    (mapped.status === 'supported' ? mapped.language?.templateGroup : undefined) ??
    'en-Latn'
  return (
    checkReplyText({
      text: reply.text,
      kind: 'final_reply',
      rating: facts.rating,
      reviewKind: facts.originalStatus === 'no_comment' ? 'rating_only' : 'text',
      languageGroup,
      privacyMode: facts.voice.privacyMode.value,
      emojiAllowed: facts.voice.emojiMode.value === 'positive',
    }).blocks.length === 0
  )
}

/** Every new publication uses the current effective voice, including retries. */
export async function assertReplyContentPublishable(
  library: Pick<ReplyLibraryRepository, 'loadSnapshot'>,
  reply: Reply,
  review: Review,
): Promise<void> {
  assertReplyTextSendable(reply.text)
  assertReplySlotsFilled(reply.text)

  const mappedReviewLanguage = mapReplyLanguageMetadata(review.languageCode)
  const languageGroup =
    (reply.replyLanguageTag
      ? parseCanonicalReplyLanguageTag(reply.replyLanguageTag)?.templateGroup
      : undefined) ??
    (mappedReviewLanguage.status === 'supported'
      ? mappedReviewLanguage.language?.templateGroup
      : undefined) ??
    'en-Latn'
  const snapshot = await library.loadSnapshot(review.organizationId, review.propertyId)
  const voice = snapshot
    ? resolveVoice(BUILTIN_REPLY_VOICE, snapshot.accountVoice, snapshot.propertyVoice)
    : null
  const findings = checkReplyText({
    text: reply.text,
    kind: 'final_reply',
    rating: review.rating,
    reviewKind: review.text == null || review.text.trim() === '' ? 'rating_only' : 'text',
    languageGroup,
    privacyMode: voice?.privacyMode.value ?? false,
    emojiAllowed: voice?.emojiMode.value === 'positive',
  }).blocks
  if (findings.length > 0) {
    throw reviewError('invalid_reply', 'Reply failed required safety checks', {
      findingCodes: findings.map(({ code }) => code),
    })
  }
}
