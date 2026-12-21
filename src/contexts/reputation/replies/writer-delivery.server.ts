import { editorVersions } from './reply-editor-versions.server'
import type { KeyObject } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { adoptDraftWriterMeasurement } from '#/shared/db/ai/draft-measurement-assignment'
import type { Tx } from '#/shared/outbox/commit'
import type { AuthContext } from '#/shared/domain/auth-context'
import { matchesExpectedReply } from '#/shared/reply/reply-revision'
import {
  verifyReplyWriter,
  digestRenderedReply,
} from '#/shared/reply/ai-reply-provenance'
import {
  writerOrigin,
  type ReplyWriterOrigin,
  type ReplyWriterProof,
} from '#/shared/reply/reply-drafting-v3-binding'
import { writerEnvelope, type PendingWriter } from '#/shared/reply/writer-preview.server'
import type { DeliveryCommand } from './reply-delivery.contracts'
import {
  changed,
  requireEditable,
  deliveryTime,
  validateSourceDeadline,
  type DeliveryFacts,
  type InternalReply,
  type DeliverySnapshot,
} from './reply-delivery-snapshot.server'
import { credentialScope, type PreviewServices } from './local-preview.server'
import { attachRenderedDetails } from './reply-detail-authority.server'
import { exactAttachments } from './reply-origin-check.server'
import { capturePredecessor, issueRestore } from './reply-restore.server'
import { savedAck, replaceDraft } from './draft-delivery-store.server'
import {
  adoptWriterFrame,
  checkWriterFrame,
  shorterPredecessor,
  writerScope,
} from './writer-frame-check.server'

export type WriterServices = PreviewServices &
  Readonly<{
    provenanceKeys?: ReadonlyMap<string, KeyObject>
  }>
type Session = Readonly<{
  tx: Tx
  current: DeliverySnapshot
  ctx: AuthContext
  deps: WriterServices
}>

function checkedWriterProof(
  { ctx, deps, current: { facts } }: Session,
  pending: PendingWriter,
) {
  const { provenanceKeys, writerAuthority, clock } = deps
  const { innerProof, text, expectedReply, requestKey } = pending
  const proof = provenanceKeys ? verifyReplyWriter(innerProof, provenanceKeys) : null
  if (
    !proof ||
    !writerAuthority ||
    !deps.credentials ||
    proof.organizationId !== ctx.organizationId ||
    proof.actorId !== ctx.userId ||
    proof.propertyId !== facts.propertyId ||
    proof.reviewId !== facts.reviewId ||
    proof.requestKey !== requestKey ||
    proof.replyInputVersion !== facts.replyInputVersion ||
    proof.sourceEpoch !== facts.sourceEpoch ||
    proof.sourceRevision !== facts.sourceRevision ||
    proof.tokenExpiresAtEpochMillis <= clock().getTime() ||
    proof.issuedAtEpochMillis > clock().getTime() ||
    !matchesExpectedReply(proof.baseReply, expectedReply) ||
    text.normalize('NFKC') !== text ||
    digestRenderedReply(text) !== proof.renderedSuggestionDigest
  )
    changed()
  return { proof, writerAuthority }
}

function verifyCommittedWriter(
  facts: DeliveryFacts,
  replay: InternalReply,
  proof: ReplyWriterProof,
  { expectedReply, text }: PendingWriter,
  origin: ReplyWriterOrigin,
  rendered: NonNullable<ReturnType<typeof checkWriterFrame>>,
) {
  if (
    replay.originKind !== 'provider' ||
    replay.originInputVersion !== facts.replyInputVersion ||
    replay.text !== text ||
    replay.status !== 'draft' ||
    replay.stateRevision !== (expectedReply?.stateRevision ?? 0) + 1 ||
    replay.replyLanguageTag !== proof.concreteLanguageTag ||
    replay.aiDraftExpiresAt?.getTime() !== proof.draftExpiresAtEpochMillis ||
    !replay.adoptionId ||
    !isDeepStrictEqual(replay.originWriter, origin) ||
    !exactAttachments(facts, rendered, replay.detailBlocks) ||
    (expectedReply && replay.id !== expectedReply.id) ||
    facts.replyStateRevision !== proof.baseReplyStateRevision + 1
  )
    changed()
}

async function verifyPredecessor(
  { tx, deps, current: { facts, reply } }: Session,
  proof: ReplyWriterProof,
  expectedReply: PendingWriter['expectedReply'],
  writerAuthority: NonNullable<WriterServices['writerAuthority']>,
) {
  requireEditable(reply, expectedReply)
  if (proof.baseReplyStateRevision !== facts.replyStateRevision) changed()
  if (proof.frame.shorter !== null) {
    const predecessor = await shorterPredecessor(
      tx,
      writerAuthority,
      facts,
      reply,
      proof.concreteLanguageTag,
      deps.clock(),
    )
    if (
      !predecessor ||
      predecessor.targetKind !== proof.targetKind ||
      predecessor.cap !== proof.frame.shorter ||
      predecessor.signerDigest !== proof.frame.signerDigest ||
      predecessor.signOff !== proof.frame.indices.signOff
    )
      changed()
  }
}

async function verify(
  session: Session,
  pending: PendingWriter,
  boundary: 'delivery' | 'acceptance',
) {
  const {
    tx,
    ctx,
    deps,
    current: { facts, reply },
  } = session
  const { text, expectedReply } = pending
  const { proof, writerAuthority } = checkedWriterProof(session, pending)
  const origin = writerOrigin(proof)
  const replay =
    boundary === 'acceptance' && reply?.originOperationId === proof.operationId
      ? reply
      : null
  const rendered = checkWriterFrame(facts, origin, text, !replay)
  if (!rendered) changed()
  if (replay) {
    verifyCommittedWriter(facts, replay, proof, pending, origin, rendered)
  } else {
    await verifyPredecessor(session, proof, expectedReply, writerAuthority)
  }
  const incoming = { actor: ctx, proof, boundary }
  if (
    !(await writerAuthority.current(tx, {
      ...writerScope(facts),
      origin,
      baseReplyStateRevision: proof.baseReplyStateRevision,
      replyDraftingEpoch: proof.replyDraftingEpoch,
      propertyProfileVersion: proof.propertyProfileVersion,
      incoming,
      ...(replay
        ? {
            adopted: {
              stateRevision: replay.stateRevision,
              replyStateRevision: facts.replyStateRevision,
            },
          }
        : {}),
    }))
  )
    changed()
  const checkedAt = await deliveryTime(tx, deps)
  validateSourceDeadline(facts, checkedAt)
  if (proof.tokenExpiresAtEpochMillis <= checkedAt.getTime()) changed()
  return { origin, proof, rendered, replay, incoming, writerAuthority }
}

/** Reputation mints only the optional sealed restoration of the previous
 * manager state. AI wraps this with the signed result for the web session. */
export async function prepareWriter(session: Session, input: PendingWriter) {
  const {
    tx,
    ctx,
    deps,
    current: { reply, facts },
  } = session
  const { proof } = await verify(session, input, 'delivery')
  const prior = await capturePredecessor(tx, deps.credentials, facts, reply, deps.clock())
  const restoreReceipt = prior
    ? issueRestore(
        deps.credentials,
        credentialScope(ctx),
        facts,
        prior,
        { id: prior.reply.id, stateRevision: prior.reply.stateRevision + 1 },
        deps.clock(),
        proof.tokenExpiresAtEpochMillis,
      )
    : null
  const editor = await editorVersions(tx, facts, deps.drafting)
  if (proof.tokenExpiresAtEpochMillis <= (await deliveryTime(tx, deps)).getTime())
    changed()
  return { proof, restoreReceipt, editor }
}

export async function acceptWriter(
  session: Session,
  input: DeliveryCommand<'accept_provider'>,
) {
  const { tx, ctx, deps, current } = session
  const { facts, reply } = current
  if (!deps.credentials) changed()
  const opened = writerEnvelope(deps.credentials).redeem({
    scope: credentialScope(ctx),
    credential: input.credential,
  })
  if (!opened.ok) changed()
  const { origin, proof, rendered, replay, incoming, writerAuthority } = await verify(
    session,
    { ...input, innerProof: opened.claims.innerProof },
    'acceptance',
  )
  if (opened.expiresAt.getTime() !== proof.tokenExpiresAtEpochMillis) changed()
  let saved = replay
  if (!saved) {
    if (
      !isDeepStrictEqual(
        opened.claims.editor,
        await editorVersions(tx, facts, deps.drafting),
      )
    )
      changed()
    const blocks = attachRenderedDetails(facts, rendered, deps.idGen)
    if (!blocks) changed()
    saved = await replaceDraft(
      tx,
      ctx,
      current,
      {
        text: input.text,
        replyLanguageTag: proof.concreteLanguageTag,
        detailBlocks: blocks.length ? blocks : null,
        originKind: 'provider',
        originInputVersion: proof.replyInputVersion,
        originSelectionId: null,
        originWriter: origin,
        adoptionId: deps.idGen(),
        originOperationId: proof.operationId,
        originAiProfileVersion: proof.version,
        originSourceEpoch: proof.sourceEpoch,
        originSourceRevision: proof.sourceRevision,
        originBaseReplyStateRevision: proof.baseReplyStateRevision,
        originReplyDraftingEpoch: proof.replyDraftingEpoch,
        originPropertyProfileVersion: proof.propertyProfileVersion,
        originConcreteLanguageTag: proof.concreteLanguageTag,
        originTemplateGroup: proof.templateGroup,
        aiDraftExpiresAt: new Date(proof.draftExpiresAtEpochMillis),
      },
      null,
      deps.clock(),
    )
    if (
      !(await writerAuthority.adopt(tx, {
        ...incoming,
        stateRevision: saved.stateRevision,
        replyStateRevision: facts.replyStateRevision + 1,
      }))
    )
      changed()
    await adoptWriterFrame(tx, proof, rendered.frame.version, deps.clock())
    await adoptDraftWriterMeasurement(
      tx,
      { before: reply ?? { id: saved.id, stateRevision: 0 }, after: saved },
      {
        organizationId: facts.organizationId,
        propertyId: facts.propertyId,
        reviewId: facts.reviewId,
        actorUserId: ctx.userId,
        operationId: proof.operationId,
        requestKey: proof.requestKey,
      },
    )
  }
  const ack = await savedAck(
    tx,
    deps,
    ctx,
    facts,
    saved,
    proof.baseReply ? 'saved' : 'absent',
    null,
    opened.expiresAt,
  )
  return { ...ack, restoreReceipt: opened.claims.restoreReceipt }
}
