import type { KeyObject } from 'node:crypto'
import type { ReplyDraftingProgressSink } from '#/shared/reply/reply-drafting-progress'
import { mapReviewLanguageMetadata } from '#/shared/ai-review-language-catalogue'
import {
  resolveConcreteReplyLanguage,
  type ReplyLanguageDetector,
} from '#/shared/ai-reply-language-verifier'
import type { ReplyWebCredentials } from '#/shared/reply/reply-web-credential.server'
import {
  draftTerminalSchema,
  type DraftProgress,
  type DraftTerminal,
  type DraftEnd,
} from '#/shared/reply/draft-session'
import type {
  DraftingInputs,
  LocalPreparation,
  ReserveWrittenReplyFrame,
} from '#/contexts/reputation/public-api'
import { draftAction } from '#/shared/domain/draft-measurement'
import { recordWriterMeasurement, type DraftWriterRecorder } from './measurement.server'
import { createWriterPreviewIssuer } from './writer-preview.server'
import type {
  DraftStageControl,
  DraftStageEndReason,
} from './draft-stage-contract.server'
import {
  runWrittenReply,
  type WrittenReplyResult,
  type WrittenReplyIntent,
  type WrittenReplySnapshot,
} from './written-reply.server'
import type { WrittenAttemptPorts } from './written-reply-attempt.server'
import type { DraftAccess } from './drafting-checks.server'
import { withinDraftAttempt } from './draft-attempt-check.server'
import type { LiveDraft, WrittenSource } from './draft-session-read.server'

type Control = DraftStageControl<DraftTerminal, DraftProgress>
type Writer = Pick<
  WrittenAttemptPorts,
  'admission' | 'operations' | 'inference' | 'wait'
> & {
  reserveFrame: ReserveWrittenReplyFrame
  provenanceKeys: ReadonlyMap<string, KeyObject>
  detector(): Promise<ReplyLanguageDetector>
  ensureReady(): Promise<void>
}
export type DraftProducerDependencies = Readonly<{
  inputs: DraftingInputs
  access: DraftAccess
  credentials?: ReplyWebCredentials
  id: () => string
  now: () => number
  writer?: Writer
  record?: DraftWriterRecorder
}>

export function draftEnded(why: DraftStageEndReason): DraftEnd {
  const reason = why === 'stale' ? 'changed' : why
  return {
    status: why === 'cancelled' || why === 'deferred' ? why : 'unavailable',
    reason,
  }
}

function resolveTarget(
  live: LiveDraft,
  source: WrittenSource,
  detector: ReplyLanguageDetector,
) {
  const { target, targetTag } = live.session
  if (target.kind === 'explicit') return null
  if (target.kind === 'property_default') return targetTag
  const metadata = mapReviewLanguageMetadata(source.observation.languageCode)
  if (metadata.status !== 'supported' || !source.observation.text) return null
  const verified = resolveConcreteReplyLanguage({
    evaluatedLanguage: metadata.language,
    text: source.observation.text,
    detector,
  })
  return verified.status === 'resolved' &&
    (!targetTag || verified.language.tag === targetTag)
    ? verified.language.tag
    : null
}

function previewBase(session: LiveDraft['session']) {
  const { reviewId, propertyId, replyInputVersion, expectedReply, requestKey } = session
  return { reviewId, propertyId, replyInputVersion, expectedReply, requestKey }
}

async function local(
  deps: DraftProducerDependencies,
  live: LiveDraft,
  control: Control,
  fallback?: LocalPreparation['fallback'],
): Promise<DraftTerminal> {
  const { session, actor, authorization } = live
  const {
    replyInputVersion,
    target,
    preparation,
    tone,
    includeContact,
    voiceVersion,
    profileVersion,
    catalogueVersion,
  } = session
  const versions = { voiceVersion, profileVersion, catalogueVersion }
  const base = previewBase(session)
  const unavailable = control.end.bind(null, 'unavailable')
  const input: LocalPreparation = {
    ...base,
    target,
    preparation,
    tone,
    includeContact,
    fallback,
    originalGrant: authorization?.grant,
    expectedVersions: versions,
  }
  const offer = fallback ? await deps.inputs.checkFallback(input, actor) : null
  if (fallback && (!offer || !(await control.offerTemplate()))) return unavailable()
  if (!control.canSend() || !(await live.revalidate())) return unavailable()
  live.delivering()
  const result = await deps.inputs.localPreview(
    { ...input, offer: offer ?? undefined },
    actor,
  )
  if (result.status !== 'local_preview')
    return { status: 'unavailable', reason: result.reason }
  if (session.targetTag && result.languageTag !== session.targetTag) return unavailable()
  return draftTerminalSchema.parse({
    ...result,
    replyInputVersion,
    ...versions,
    overrides: [],
    guestLanguage:
      result.guestLanguage ??
      (fallback && target.kind === 'review_language' ? fallback.languageTag : null),
  })
}

/** Discard private progress details before they reach any subscriber. */
function publicProgress(control: Control): ReplyDraftingProgressSink {
  return ({ step }) => {
    if (
      step === 'reading' ||
      step === 'writing' ||
      step === 'checking' ||
      step === 'rewording'
    )
      control.progress({
        status: 'progress',
        step: step === 'rewording' ? 'writing' : step,
      })
  }
}

async function measureWriter(
  deps: DraftProducerDependencies,
  intent: WrittenReplyIntent,
  trigger: LiveDraft['session']['trigger'],
  operationId: string,
  started: number,
  result: WrittenReplyResult,
) {
  const {
    organizationId,
    propertyId,
    actorUserId,
    reviewId,
    admission,
    shorter,
    override,
    tone,
  } = intent
  await recordWriterMeasurement(
    { record: deps.record, nowEpochMillis: deps.now },
    {
      organizationId,
      propertyId,
      actorUserId,
      reviewId,
      writerOperationId: operationId,
      startedEpochMillis: started,
      action: draftAction({
        admission,
        shorter: !!shorter,
        override: !!override,
        languageChanged: trigger === 'language',
        tone: trigger === 'tone' && !!tone,
        requested: trigger === 'try_again' ? 'try_again' : 'draft',
      }),
      outcome: result.status === 'checked' ? 'ready' : 'refused',
      refusalCode: result.status === 'checked' ? null : 'completed_without_delivery',
    },
  )
}

async function deliverWritten(
  deps: DraftProducerDependencies,
  credentials: ReplyWebCredentials,
  live: LiveDraft,
  control: Control,
  facts: WrittenSource,
  languageTag: string,
  result: WrittenReplyResult,
): Promise<DraftTerminal> {
  const { session, actor } = live
  const { replyInputVersion, target, voiceVersion, profileVersion, catalogueVersion } =
    session
  const base = previewBase(session)
  const unavailable = control.end.bind(null, 'unavailable')
  if (result.status === 'existing')
    return { status: 'unavailable', reason: 'in_progress' }
  if (result.status === 'manual')
    return result.code ? { status: 'unavailable', reason: result.code } : unavailable()
  if (result.status === 'eligible_template')
    return local(deps, live, control, result.fallback)
  if (!result.innerProof || !control.canSend()) return unavailable()
  live.delivering()
  const issue = createWriterPreviewIssuer({
    credentials,
    prepare: deps.inputs.prepareWriter,
  })
  const preview = await issue(
    { ...base, innerProof: result.innerProof, text: result.text },
    actor,
  )
  if (
    preview.scenario !== result.case ||
    preview.languageTag !== languageTag ||
    preview.voiceVersion !== voiceVersion ||
    preview.profileVersion !== profileVersion ||
    preview.catalogueVersion !== catalogueVersion
  )
    return unavailable()
  return draftTerminalSchema.parse({
    ...preview,
    target,
    replyInputVersion,
    overrides: result.overrides ?? [],
    guestLanguage: target.kind === 'review_language' ? languageTag : facts.guestLanguage,
  })
}

export async function produceDraft(
  deps: DraftProducerDependencies,
  live: LiveDraft,
  control: Control,
  started: number,
): Promise<DraftTerminal> {
  const { facts, authorization, session, actor } = live
  const {
    replyInputVersion,
    requestKey,
    target,
    trigger,
    preparation,
    voiceVersion,
    profileVersion,
    catalogueVersion,
    tone,
    override,
    includeContact,
  } = session
  const unavailable = control.end.bind(null, 'unavailable')
  if (!deps.credentials || !control.canSend() || !(await live.revalidate()))
    return unavailable()
  if (facts.route !== 'written') return local(deps, live, control)
  const { writer, now } = deps
  if (
    !writer ||
    !writer.provenanceKeys.size ||
    !authorization ||
    target.kind === 'explicit'
  )
    return unavailable()
  // Only a fully authorised, current screen can report a lost signer choice.
  // Never downgrade an unverifiable Shorter request to an ordinary draft.
  if (trigger === 'shorter' && facts.shorter?.targetKind !== target.kind)
    return { status: 'unavailable', reason: 'shorter_unavailable' }
  await writer.ensureReady()
  const detector = await writer.detector()
  const languageTag = resolveTarget(live, facts, detector)
  if (!languageTag || !control.canSend()) return unavailable()
  const {
    organizationId,
    baseReplyStateRevision,
    sourceRevision,
    sourceEpoch,
    delivery,
    shorter,
  } = facts
  const admission = preparation === 'automatic' ? 'background' : 'interactive'
  const intent: WrittenReplyIntent = {
    organizationId,
    actorUserId: actor.userId,
    propertyId: facts.propertyId,
    reviewId: facts.reviewId,
    sourceEpoch,
    sourceRevision,
    replyInputVersion,
    requestKey,
    languageTag,
    baseReplyStateRevision,
    voiceVersion,
    admission,
    override,
    tone,
    includeContact,
    ...(shorter ? { shorter } : {}),
    delivery,
    editor: { trigger, initialTag: session.targetTag, profileVersion, catalogueVersion },
  }
  const snapshot: WrittenReplySnapshot = {
    actorUserId: actor.userId,
    access: 'granted',
    accessExpiresAtEpochMillis: live.expiresAt,
    urgentConflict: false,
    replyInputVersion,
    baseReplyStateRevision,
    voiceVersion,
    voiceVersions: facts.voiceVersions,
    voice: facts.voice,
    state: facts.state,
    reviewerDisplayName: facts.reviewerDisplayName,
    knownIdentities: [],
    googlePrimaryCategory: facts.googlePrimaryCategory,
    brand: facts.brand,
    delivery,
    observation: facts.observation,
    authorization: authorization.authorization,
    profile: authorization.profile,
    stopFence: authorization.stopFence,
    ...(shorter ? { acknowledgedShorter: shorter } : {}),
  }
  let operationId: string | undefined
  let stopped: DraftStageEndReason | undefined
  const result = await runWrittenReply(
    {
      ...writer,
      now,
      detector,
      id: deps.id,
      policy: deps.access.policy,
      owner: control,
      stopped: (reason) => {
        stopped = reason
      },
      attemptedWriter: (id) => {
        operationId = id
      },
      read: async () => ((await live.revalidate()) ? snapshot : null),
      onDecision: live.onDecision,
      inference: {
        draftStage: (request, signal, progress, bindPrepared) =>
          withinDraftAttempt(request, live.check, control.canSend, () =>
            writer.inference.draftStage(request, signal, progress, bindPrepared),
          ),
      },
    },
    intent,
    control.signal,
    publicProgress(control),
    started,
  )
  if (operationId)
    await measureWriter(deps, intent, trigger, operationId, started, result)
  if (stopped) return control.end(stopped)
  return deliverWritten(deps, deps.credentials, live, control, facts, languageTag, result)
}
