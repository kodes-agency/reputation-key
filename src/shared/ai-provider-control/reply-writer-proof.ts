import { parseCanonicalReplyLanguageTag } from '../ai-review-language-catalogue'
import type { KeyObject } from 'node:crypto'
import {
  verifyReplyLanguageOutput,
  type ReplyLanguageDetector,
} from '../ai-reply-language-verifier'
import type { ReplyStageRequest } from '../ai-gateway/ai-gateway-transport-contract'
import { REPLY_DRAFTING_V3 as draft } from '../domain/reply-drafting-v3'
import { replyCommentProblem } from '../google-provider-control/reply-comment'
import {
  AI_REPLY_ADOPTION_WINDOW_MILLIS,
  digestRenderedReply,
  signReplyWriter,
} from '../reply/ai-reply-provenance'
import {
  REPLY_WRITER_DIGEST,
  REPLY_CLASSIFIER_DIGEST,
  writerProofSchema,
} from '../reply/reply-drafting-v3-binding'
import { draftingLanguage } from '../reply/reply-drafting-v3'
import { REPLY_CLASSIFIER, REPLY_WRITER } from '../reply/reply-scenario-profile'
import {
  checkedReplyDecision,
  type ReplyScenarioSource,
} from '../reply/reply-scenario-request'
import { assembleWriterReply } from '../reply-library/scenario-reply'
import { checkReplyText } from '../reply-library/reply-checks'
import type { AcceptedGatewayResult } from './contracts'

export type ReplySigning = Readonly<{
  now: () => number
  replyLanguageDetector: ReplyLanguageDetector
  provenanceKid: string
  provenancePrivateKey: KeyObject
}>

/** The local frame is kept out of the provider payload. Bind the exact visible
 * result after checking both the body and the complete local assembly. */
export function acceptedWriter(
  request: ReplyStageRequest,
  source: ReplyScenarioSource,
  body: string,
  deps: ReplySigning,
): AcceptedGatewayResult | null {
  const { binding, operationId, permitId } = request
  const { assembly, writer } = request.source
  const {
    capabilityFence: fence,
    concreteReplyLanguage: target,
    replyDraftingV3: metadata,
  } = binding
  if (
    !assembly ||
    !writer ||
    !target ||
    !metadata ||
    metadata.stage === 'classify' ||
    fence.capability !== 'reply_drafting'
  )
    return null
  const { stage } = metadata
  const { frame, baseReply, privacyMode, emojiAllowed } = assembly
  const verified = checkedReplyDecision(
    source,
    writer.decision,
    writer.override,
    request.source.pestControl === true,
  )
  const checkedLanguage = parseCanonicalReplyLanguageTag(target.tag)
  const group = draftingLanguage(target.tag)
  if (
    !verified ||
    verified.case !== frame.scenario ||
    verified.topic !== frame.topic ||
    !group ||
    !checkedLanguage ||
    REPLY_WRITER.profile.profileDigest !== REPLY_WRITER_DIGEST ||
    REPLY_CLASSIFIER.profile.profileDigest !== REPLY_CLASSIFIER_DIGEST ||
    (emojiAllowed && (verified.case !== 'praise' || source.rating < 4))
  )
    return null
  const { text, parts, range } = assembleWriterReply(body, assembly.parts)
  const exemptions = [
    parts.greeting,
    parts.contact,
    parts.signature,
    request.source.businessName,
  ].filter((value): value is string => !!value)
  if (
    parts.contact !== assembly.parts.contact ||
    text !== text.normalize('NFKC') ||
    replyCommentProblem(text) !== null ||
    checkReplyText({
      text,
      kind: 'final_reply',
      rating: source.rating,
      reviewKind: 'text',
      languageGroup: group,
      privacyMode,
      emojiAllowed,
    }).blocks.length ||
    verifyReplyLanguageOutput(
      text,
      checkedLanguage,
      deps.replyLanguageDetector,
      exemptions,
    ).status !== 'valid'
  )
    return null
  const renderedSuggestionDigest = digestRenderedReply(text)
  return {
    buildResponse(receipt, admission) {
      const issuedAtEpochMillis = deps.now()
      if (
        receipt.operationId !== operationId ||
        receipt.permitId !== permitId ||
        receipt.attemptNumber !== 1 ||
        admission.operationId !== operationId ||
        admission.permitId !== permitId ||
        admission.attemptNumber !== 1 ||
        !receipt.usageKnown ||
        receipt.disposition !== 'success' ||
        receipt.settlementState !== 'settled' ||
        issuedAtEpochMillis >= metadata.deadlineEpochMillis
      )
        throw new TypeError('Writer result unavailable')
      const expiry = Math.min(
        issuedAtEpochMillis + AI_REPLY_ADOPTION_WINDOW_MILLIS,
        request.observedContentExpiresAtEpochMillis,
      )
      const proof = writerProofSchema.safeParse({
        version: 'reply-draft-v5',
        kid: deps.provenanceKid,
        operationId,
        executionPermitId: permitId,
        executionAttempt: 1,
        profileDigest: REPLY_WRITER_DIGEST,
        classifierDigest: REPLY_CLASSIFIER_DIGEST,
        writerOperationId: metadata.repairParentOperationId ?? operationId,
        classificationId: metadata.classifierOperationId,
        decisionId: metadata.decisionId,
        authorizationLineageId: binding.authorizationLineageId,
        noticeVersion: binding.noticeVersion,
        noticeDigest: binding.noticeDigest,
        googleConnectionId: assembly.googleConnectionId,
        replyBrandProfileVersion: binding.replyBrandProfileVersion,
        replyBrandDisplayNameDigest: binding.replyBrandDisplayNameDigest,
        frame,
        body: range,
        targetKind: assembly.targetKind,
        templateGroup: group,
        concreteLanguageTag: target.tag,
        sourceEpoch: binding.sourceEpoch,
        sourceRevision: binding.sourceRevision,
        replyDraftingEpoch: fence.replyDraftingEpoch,
        propertyProfileVersion: binding.propertyProfileVersion,
        baseReplyStateRevision: fence.baseReplyStateRevision,
        baseReply,
        replyInputVersion: metadata.replyInputVersion,
        actorId: request.actorId,
        organizationId: request.organizationId,
        propertyId: request.propertyId,
        reviewId: request.internalSubjectId,
        requestKey: metadata.requestKey,
        intentDigest: metadata.intentDigest,
        providerDeploymentProfileVersion: draft.deployment,
        operationProfileVersion: draft.writer.operation,
        promptVersion: draft.writer.prompt,
        contract: draft.gateway,
        renderedSuggestionDigest,
        issuedAtEpochMillis,
        tokenExpiresAtEpochMillis: expiry,
        draftExpiresAtEpochMillis: expiry,
      })
      if (!proof.success) throw new TypeError('Invalid writer binding')
      return {
        route: 'reply-suggestion',
        status: 'success',
        result: {
          stage,
          body,
          innerProof: signReplyWriter(proof.data, deps.provenancePrivateKey),
        },
        settlementReceipt: receipt,
      }
    },
  }
}
