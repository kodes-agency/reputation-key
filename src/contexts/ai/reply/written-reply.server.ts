import { isDeepStrictEqual } from 'node:util'
import {
  replyStyleDigest,
  type ReplyStageRequest,
  type ReplyStagePayload,
} from '#/shared/ai-gateway/ai-gateway-transport-contract'
import {
  verifyReplyLanguageOutput,
  type ReplyLanguageDetector,
} from '#/shared/ai-reply-language-verifier'
import { checkedReplyDecision } from '#/shared/reply/reply-scenario-request'
import { replyRepairFaultsSchema } from '#/shared/reply/reply-drafting-v3'
import {
  verifyReplyWriter,
  digestRenderedReply,
} from '#/shared/reply/ai-reply-provenance'
import { replyWriterAssemblySchema } from '#/shared/reply/reply-drafting-v3-binding'
import type { KeyObject } from 'node:crypto'
import { renderScenarioReply, scenarioParts } from '#/shared/reply-library/scenario-reply'
import type { ReserveWrittenReplyFrame } from '#/contexts/reputation/public-api'
import type { AiOperationRecord } from '../execution/ai-operation-store.port.server'
import {
  REPLY_DRAFTING_V3,
  type ReplyDraftingV3Binding,
} from '#/shared/domain/reply-drafting-v3'
import { bodyWordCount } from '#/shared/reply-library/local-replies'
import { WRITTEN_SCENARIOS } from '#/shared/reply/reply-scenario-cases'
import type { VerifiedReplyScenario } from '../analysis/reply-urgent-conflict.server'
import type { WrittenScenario } from '#/shared/reply/reply-scenario'
import type { ReplyDraftingProgressSink } from '#/shared/reply/reply-drafting-progress'
import { writtenAttempts, type WrittenAttemptPorts } from './written-reply-attempt.server'
import {
  prepareWrittenReply,
  type ReadWrittenReply,
  type WrittenReplySnapshot,
  type WrittenReplyContext,
  type WrittenReplyIntent,
} from './written-reply-input.server'

export type {
  WrittenReplySnapshot,
  WrittenReplyIntent,
} from './written-reply-input.server'

type Dependencies = WrittenAttemptPorts &
  Readonly<{
    id: () => string
    detector: ReplyLanguageDetector
    read: ReadWrittenReply
    reserveFrame: ReserveWrittenReplyFrame
    provenanceKeys?: ReadonlyMap<string, KeyObject>
    /** Recheck this decision against the current source, grant and urgent findings. */
    onDecision: (verified: VerifiedReplyScenario, rootId: string) => Promise<boolean>
  }>

/** Internal, short-lived output. It does not carry delivery or adoption authority. */
export type WrittenReplyResult =
  | Readonly<{ status: 'existing' }>
  | Readonly<{ status: 'manual'; code?: 'shorter_unavailable' }>
  | Readonly<{
      status: 'eligible_template'
      fallback: NonNullable<
        import('#/contexts/reputation/public-api').LocalPreparation['fallback']
      >
    }>
  | Readonly<{
      status: 'checked'
      overrides?: WrittenScenario[]
      operationId: string
      innerProof?: string
      stage: 'write' | 'repair'
      text: string
      case: WrittenScenario
      deadlineEpochMillis: number
    }>

const manual = { status: 'manual' } as const

type Draft = Readonly<{
  ports: Dependencies
  source: WrittenReplyContext
  facts: WrittenReplySnapshot
  live: () => Promise<boolean>
  run: ReturnType<typeof writtenAttempts>
}>
type WriterBinding = Omit<ReplyDraftingV3Binding, 'stage'> & {
  classifierOperationId: string
}
type Writer = NonNullable<ReplyStageRequest['source']['writer']>
type Body = Extract<ReplyStagePayload, { stage: 'write' | 'repair' }>

async function prepareWriter(
  { ports, facts, source }: Draft,
  decision: Writer['decision'],
  verified: VerifiedReplyScenario,
) {
  const { input, numbered } = source
  const frame = await ports.reserveFrame({
    organizationId: input.organizationId,
    propertyId: input.propertyId,
    propertyName: facts.brand.displayName,
    versions: facts.voiceVersions,
    generationSeed: source.actionKey,
    nowEpochMillis: ports.now(),
    state: facts.state,
    voice: facts.voice,
    rating: numbered.rating,
    scenario: verified.case,
    languageTag: source.target.tag,
    topic: verified.topic,
    guestWords: bodyWordCount(source.source.text),
    tone: input.tone,
    shorter: input.shorter?.cap,
    keepSignOff: input.shorter?.signOff,
    override: input.override,
    includeContact: input.includeContact,
  })
  if (
    input.delivery &&
    input.shorter &&
    (!frame?.commitment || frame.commitment.signerDigest !== input.shorter.signerDigest)
  )
    return { status: 'manual', code: 'shorter_unavailable' } as const
  if (!frame) return manual
  const { resolved, choices } = frame
  const assembly = input.delivery
    ? replyWriterAssemblySchema.parse({
        ...input.delivery,
        frame: frame.commitment,
        parts: scenarioParts({
          resolved,
          choices,
          voice: facts.voice,
          propertyName: facts.brand.displayName,
          reviewerDisplayName: facts.reviewerDisplayName,
        }),
        privacyMode: facts.voice.privacyMode.value,
        emojiAllowed: resolved.emojiMode === 'positive' && resolved.allowCelebration,
      })
    : undefined
  if (assembly && !ports.provenanceKeys?.size) return manual
  const writer: Writer = {
    decision,
    variation: choices.opening,
    style: resolved.style,
    ...(input.override ? { override: input.override } : {}),
    ...(facts.voice.privacyMode.value ? { privacy: true as const } : {}),
  }
  return { status: 'ready' as const, writer, assembly, resolved, choices, verified }
}
type PreparedWriter = Extract<
  Awaited<ReturnType<typeof prepareWriter>>,
  { status: 'ready' }
>

function validProof(
  { ports, source }: Draft,
  assembly: PreparedWriter['assembly'],
  bound: WriterBinding,
  operation: AiOperationRecord,
  innerProof: string | undefined,
  text: string,
) {
  const { input } = source
  if (!assembly) return !innerProof
  const proof =
    innerProof && ports.provenanceKeys
      ? verifyReplyWriter(innerProof, ports.provenanceKeys)
      : null
  return (
    !!proof &&
    proof.operationId === operation.id &&
    proof.executionPermitId === operation.executionPermitId &&
    proof.classificationId === bound.classifierOperationId &&
    proof.decisionId === bound.decisionId &&
    proof.replyInputVersion === bound.replyInputVersion &&
    proof.intentDigest === bound.intentDigest &&
    proof.requestKey === input.requestKey &&
    proof.actorId === input.actorUserId &&
    proof.reviewId === input.reviewId &&
    proof.organizationId === input.organizationId &&
    proof.propertyId === input.propertyId &&
    proof.googleConnectionId === assembly.googleConnectionId &&
    proof.targetKind === assembly.targetKind &&
    proof.concreteLanguageTag === source.target.tag &&
    isDeepStrictEqual(proof.baseReply, assembly.baseReply) &&
    isDeepStrictEqual(proof.frame, assembly.frame) &&
    proof.renderedSuggestionDigest === digestRenderedReply(text) &&
    proof.tokenExpiresAtEpochMillis > ports.now()
  )
}

async function completeWriter(
  draft: Draft,
  prepared: PreparedWriter,
  bound: WriterBinding,
  operation: AiOperationRecord,
  result: Body,
): Promise<WrittenReplyResult> {
  const { ports, facts, source, live } = draft
  const { deadline, numbered } = source
  const { assembly, resolved, choices, verified, writer } = prepared
  const pestControl = source.source.pestControl === true
  const preview = renderScenarioReply({
    route: 'written',
    body: result.body,
    resolved,
    choices,
    voice: facts.voice,
    propertyName: facts.brand.displayName,
    reviewerDisplayName: facts.reviewerDisplayName,
  })
  if (preview.status !== 'ready') return manual
  const exemptions = [
    preview.parts.contact,
    preview.parts.signature,
    facts.brand.displayName,
    facts.reviewerDisplayName,
  ].filter((value): value is string => !!value)
  if (
    verifyReplyLanguageOutput(preview.text, source.target, ports.detector, exemptions)
      .status !== 'valid' ||
    !(await live())
  )
    return manual
  const { innerProof } = result
  if (!validProof(draft, assembly, bound, operation, innerProof, preview.text))
    return manual
  return {
    status: 'checked',
    ...(innerProof
      ? {
          innerProof,
          overrides: WRITTEN_SCENARIOS.filter(
            (option) =>
              option !== verified.case &&
              checkedReplyDecision(numbered, writer.decision, option, pestControl)
                ?.case === option,
          ),
        }
      : {}),
    case: verified.case,
    stage: result.stage,
    text: preview.text,
    deadlineEpochMillis: deadline,
    operationId: operation.id,
  }
}

async function write(
  draft: Draft,
  prepared: PreparedWriter,
  bound: WriterBinding,
): Promise<WrittenReplyResult> {
  const { ports, source, run, live } = draft
  const { input, deadline } = source
  const { writer, assembly, verified } = prepared
  async function offer(
    operationId: string,
    eligible?: true,
  ): Promise<WrittenReplyResult> {
    if (!input.delivery || !ports.owner || !eligible || !(await live())) return manual
    return {
      status: 'eligible_template',
      fallback: {
        scenario: verified.case,
        topic: verified.topic,
        languageTag: input.languageTag,
        ...(input.shorter ? { shorter: input.shorter.cap } : {}),
        proof: {
          operationId: bound.classifierOperationId,
          failedOperationId: operationId,
          decisionId: bound.decisionId,
          deadline,
        },
      },
    }
  }
  let written = await run({ metadata: { ...bound, stage: 'write' }, writer, assembly })
  if (written.status !== 'settled') return written
  if (written.response.status === 'error') {
    const eligible = replyRepairFaultsSchema.safeParse(written.response.rewriteIssues)
    if (
      !eligible.success ||
      deadline - ports.now() < REPLY_DRAFTING_V3.writer.requiredMillis
    )
      return offer(written.operation.id, written.response.checkedTemplateEligible)
    written = await run({
      metadata: {
        ...bound,
        stage: 'repair',
        repairParentOperationId: written.operation.id,
        repairFaults: eligible.data,
      },
      writer,
      assembly,
    })
    if (written.status !== 'settled') return written
  }
  const { response, operation } = written
  if (response.status === 'error')
    return offer(operation.id, response.checkedTemplateEligible)
  if (response.result.stage === 'classify') return manual
  return completeWriter(draft, prepared, bound, operation, response.result)
}

/**
 * A single owner holds the source, verified decision and transient body. A
 * re-read that no longer agrees cannot select a new route under this request.
 * Rating and short-phrase routes stay with the local renderer.
 */
export async function runWrittenReply(
  ports: Dependencies,
  intent: WrittenReplyIntent,
  signal: AbortSignal,
  progress?: ReplyDraftingProgressSink,
  start = ports.now(),
): Promise<WrittenReplyResult> {
  try {
    if (!Number.isSafeInteger(start) || start > ports.now()) return manual
    const input = structuredClone(intent)
    if (signal.aborted) return manual
    const read = await ports.read(input)
    if (!read) return manual
    const facts = structuredClone(read)
    const source = prepareWrittenReply(input, facts, ports.policy, ports.detector, start)
    if (!source) return manual
    const { deadline, numbered } = source
    // The gateway checked the decision under the same flag.
    const pestControl = source.source.pestControl === true
    const live = async () => {
      if (signal.aborted || ports.now() >= deadline) return false
      const current = await ports.read(input)
      return (
        !signal.aborted && ports.now() < deadline && isDeepStrictEqual(facts, current)
      )
    }
    const run = writtenAttempts(ports, { source, live, signal, progress })
    const root = {
      requestKey: input.requestKey,
      intentDigest: source.intentDigest,
      replyInputVersion: input.replyInputVersion,
      decisionId: ports.id(),
      deadlineEpochMillis: deadline,
      repairParentOperationId: null,
      repairFaults: [],
    }
    const classified = await run({
      metadata: {
        ...root,
        stage: 'classify',
        classifierOperationId: null,
        styleDigest: null,
      },
      writer: null,
    })
    if (classified.status !== 'settled') return classified
    if (
      classified.response.status !== 'success' ||
      classified.response.result.stage !== 'classify'
    )
      return manual
    const { decision } = classified.response.result
    const verified = checkedReplyDecision(numbered, decision, input.override, pestControl)
    // During the private pilot, a serious report needs a manager's own words.
    // Stop before opening a frame, authorizing a writer or offering a fallback.
    if (!verified || verified.case === 'serious') return manual
    if (!(await ports.onDecision(verified, classified.operation.id))) return manual
    if (
      !(await live()) ||
      deadline - ports.now() < REPLY_DRAFTING_V3.writer.requiredMillis
    )
      return manual
    const draft = { ports, source, facts, live, run }
    const prepared = await prepareWriter(draft, decision, verified)
    if (prepared.status !== 'ready') return prepared
    return await write(draft, prepared, {
      ...root,
      classifierOperationId: classified.operation.id,
      styleDigest: replyStyleDigest(prepared.writer),
    })
  } catch {
    // Do not surface potentially sensitive validation errors. The operation
    // remains fenced for normal recovery if its database write was interrupted.
    return manual
  }
}
