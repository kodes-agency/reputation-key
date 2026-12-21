import { z } from 'zod/v4'
import type { Tx } from '#/shared/outbox/commit'
import { replyRevisionSchema } from '#/shared/reply/reply-revision'
import {
  REPLY_WEB_CREDENTIAL_MAX_LIFETIME_MS,
  replyWebDigestSchema,
  type ReplyWebCredentials,
  type ReplyWebCredentialScope,
} from '#/shared/reply/reply-web-credential.server'
import { replyTagSchema, type DeliveryCommand } from './reply-delivery.contracts'
import { replyDetailBlocksSchema } from './reply-detail.contracts'
import { checkedBlocks, currentDetails } from './reply-detail-authority.server'
import { readDetailBlocks } from './draft-detail-change.server'
import {
  changed,
  type DeliveryFacts,
  type InternalReply,
} from './reply-delivery-snapshot.server'
import {
  savedChoiceSchema,
  savedLocalChoice,
  readSavedChoice,
  exactAttachments,
} from './reply-origin-check.server'

/** One saved predecessor. No body, actor name, signer, contact or drafting grant. */
export const predecessorSchema = z
  .strictObject({
    reply: replyRevisionSchema.strict(),
    origin: z.enum(['manual', 'local']),
    language: replyTagSchema.nullable(),
    selection: savedChoiceSchema.nullable(),
    textDigest: replyWebDigestSchema,
    blocks: replyDetailBlocksSchema,
    cycle: z.int().nonnegative(),
  })
  .refine((value) => (value.origin === 'local') === (value.selection !== null))
export type Predecessor = z.infer<typeof predecessorSchema>
const restoreSchema = z.strictObject({
  propertyId: z.uuid(),
  reviewId: z.uuid(),
  input: z.uuid(),
  predecessor: predecessorSchema,
  successor: replyRevisionSchema.strict(),
})
const token = (service: ReplyWebCredentials) =>
  service.purpose('reply-restore-v1', restoreSchema)
export const revisionOf = ({
  id,
  stateRevision,
}: Pick<InternalReply, 'id' | 'stateRevision'>) => ({ id, stateRevision })

export async function capturePredecessor(
  tx: Tx,
  credentials: ReplyWebCredentials | undefined,
  facts: DeliveryFacts,
  reply: InternalReply | null,
  now: Date,
): Promise<Predecessor | null> {
  // Any replacement invalidates the previous AI adoption. No credential can
  // reinstate it, re-classify it as manual or restart its adoption window.
  if (
    !credentials ||
    !reply ||
    reply.aiGenerated ||
    reply.originKind === 'provider' ||
    reply.templateRef !== null ||
    reply.status !== 'draft'
  )
    return null
  const selection =
    reply.originKind === 'local' ? await savedLocalChoice(tx, facts, reply, now) : null
  if (reply.originKind === 'local' && !selection) return null
  if (
    !reply.text &&
    (reply.publicationCycle < 1 ||
      reply.publicationState !== 'cancelled' ||
      reply.detailBlocks ||
      reply.replyLanguageTag !== null)
  )
    return null
  return {
    reply: revisionOf(reply),
    origin: selection ? 'local' : 'manual',
    language: reply.replyLanguageTag,
    selection,
    textDigest: credentials.digest('restore-text-v1', reply.text),
    blocks: checkedBlocks(reply.detailBlocks),
    cycle: reply.publicationCycle,
  }
}

export function issueRestore(
  credentials: ReplyWebCredentials | undefined,
  scope: ReplyWebCredentialScope,
  facts: DeliveryFacts,
  prior: Predecessor | null,
  successor: Pick<InternalReply, 'id' | 'stateRevision'>,
  now: Date,
  limit = Infinity,
): string | null {
  if (
    !credentials ||
    !prior ||
    prior.reply.id !== successor.id ||
    prior.reply.stateRevision + 1 !== successor.stateRevision
  )
    return null
  const end = Math.min(
    now.getTime() + REPLY_WEB_CREDENTIAL_MAX_LIFETIME_MS,
    facts.contentExpiresAt.getTime(),
    prior.selection?.expiresAt ?? Infinity,
    limit,
  )
  if (end <= now.getTime()) return null
  return token(credentials).issue({
    scope,
    claims: {
      propertyId: facts.propertyId,
      reviewId: facts.reviewId,
      input: facts.replyInputVersion,
      predecessor: prior,
      successor: revisionOf(successor),
    },
    expiresAt: new Date(end),
  }).credential
}

// Undo may restore a previously confirmed block, but cannot erase a
// warning introduced by the successor.
function checkRestoredDetails(
  facts: DeliveryFacts,
  current: InternalReply,
  prior: Predecessor,
  text: string,
) {
  const approvedForm = currentDetails(facts.state)
  const live = readDetailBlocks(text, prior.blocks, {
    replyLanguageTag: prior.language,
    approvedForm,
  })
  if (
    live.some(({ block, attached }) =>
      block.state === 'attached'
        ? !attached
        : !block.source ||
          approvedForm({ kind: block.kind, ...block.source }).status !== 'confirmed',
    )
  )
    changed()
  const unresolved = readDetailBlocks(current.text, checkedBlocks(current.detailBlocks), {
    replyLanguageTag: current.replyLanguageTag,
    approvedForm,
  })
  if (
    unresolved.some(
      ({ block, attached }) => !attached && !prior.blocks.some((p) => p.id === block.id),
    )
  )
    changed()
}

async function checkPriorSelection(
  tx: Tx,
  facts: DeliveryFacts,
  prior: Predecessor,
  text: string,
  now: Date,
) {
  const old = prior.selection
  if (old) {
    const restored = await readSavedChoice(tx, facts, old)
    if (
      !restored ||
      old.expiresAt <= now.getTime() ||
      old.expiresAt > facts.contentExpiresAt.getTime() ||
      restored.choice.languageTag !== prior.language ||
      restored.text !== text ||
      !exactAttachments(facts, restored, prior.blocks)
    )
      changed()
  }
  return old
}

export async function verifyRestore(
  tx: Tx,
  credentials: ReplyWebCredentials,
  scope: ReplyWebCredentialScope,
  facts: DeliveryFacts,
  current: InternalReply,
  input: DeliveryCommand<'restore'>,
  now: Date,
  idGen: () => string,
) {
  const proof = token(credentials).redeem({ scope, credential: input.receipt })
  if (!proof.ok || proof.expiresAt <= now) changed()
  const {
    successor,
    predecessor: prior,
    propertyId,
    reviewId,
    input: version,
  } = proof.claims
  if (
    facts.propertyId !== propertyId ||
    facts.reviewId !== reviewId ||
    version !== facts.replyInputVersion ||
    current.status !== 'draft' ||
    successor.id !== current.id ||
    successor.stateRevision !== current.stateRevision ||
    prior.reply.id !== current.id ||
    prior.reply.stateRevision + 1 !== current.stateRevision ||
    current.publicationCycle !== prior.cycle ||
    !credentials.digestMatches('restore-text-v1', input.text, prior.textDigest)
  )
    changed()
  if (
    !input.text &&
    (prior.cycle < 1 ||
      current.publicationState !== 'cancelled' ||
      prior.language !== null ||
      prior.blocks.length ||
      prior.selection)
  )
    changed()
  checkRestoredDetails(facts, current, prior, input.text)
  const old = await checkPriorSelection(tx, facts, prior, input.text, now)
  return {
    selection: old,
    predecessorRevision: prior.reply.stateRevision,
    end: proof.expiresAt,
    replacement: {
      text: input.text,
      replyLanguageTag: prior.language,
      detailBlocks: prior.blocks.length ? prior.blocks : null,
      originKind: prior.origin,
      originInputVersion: old ? facts.replyInputVersion : null,
      originSelectionId: old ? idGen() : null,
    },
  }
}
