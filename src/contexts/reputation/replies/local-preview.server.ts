import { createHmac } from 'node:crypto'
import { canonicalizeRfc8785 } from '#/shared/json/canonical-json'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod/v4'
import type { Tx } from '#/shared/outbox/commit'
import type { AuthContext } from '#/shared/domain/auth-context'
import type { ReplyWriterAuthority } from '#/contexts/ai/public-api'
import { shorterPredecessor } from './writer-frame-check.server'
import { matchesExpectedReply, replyRevisionSchema } from '#/shared/reply/reply-revision'
import {
  REPLY_WEB_CREDENTIAL_MAX_LIFETIME_MS,
  replyWebDigestSchema,
  type ReplyWebCredentials,
} from '#/shared/reply/reply-web-credential.server'
import { findLibraryOrder } from '../library/library-rotation.server'
import {
  changed,
  requireEditable,
  deliveryTime,
  validateSourceDeadline,
  type DeliveryFacts,
  type DeliverySnapshot,
} from './reply-delivery-snapshot.server'
import {
  localChoiceSchema,
  keepsSigner,
  prepareLocalChoice,
  readLocalChoice,
  type CheckedFallback,
  type CheckedLocalChoice,
} from './local-reply-choice.server'
import { draftVersionsSchema } from '#/shared/reply/draft-session'
import { editorVersions } from './reply-editor-versions.server'
import { capturePredecessor, predecessorSchema } from './reply-restore.server'
import { savedLocalChoice } from './reply-origin-check.server'
import {
  replyLocalReasonSchema,
  type DeliveryCommand,
  type DisplayedReply,
  type ReplyDeliveryOptions,
} from './reply-delivery.contracts'

const grantSchema = z.strictObject({
  authorizationLineageId: z.uuid(),
  replyDraftingEpoch: z.int().positive(),
  authorizedSourceEpoch: z.int().nonnegative(),
})
const classifierSchema = z.strictObject({
  operationId: z.uuid(),
  decisionId: z.uuid(),
  failedOperationId: z.uuid(),
  deadline: z.int().positive(),
})
export type DraftGrant = z.infer<typeof grantSchema>
export type ClassifierProof = z.infer<typeof classifierSchema>
export type LocalPreparation = DisplayedReply &
  ReplyDeliveryOptions &
  Readonly<{
    preparation: 'automatic' | 'explicit'
    requestKey: string
    /** Supplied only by the live owner of the verified dedicated decision. */
    fallback?: CheckedFallback & { proof: ClassifierProof }
    /** Automatic admission and a checked fallback retain the original grant. */
    originalGrant?: DraftGrant
    expectedVersions?: import('./reply-editor-inputs.contracts').ReplyEditorVersions
    offer?: string
  }>
type Check = Readonly<{ actor: AuthContext; facts: DeliveryFacts }>
export type LocalDraftingChecks = Readonly<{
  profile?: (
    tx: Tx,
    input: Pick<DeliveryFacts, 'organizationId' | 'propertyId' | 'sourceEpoch'>,
  ) => Promise<number | null>
  grant: (tx: Tx, input: Check) => Promise<DraftGrant | null>
  classifier: (
    tx: Tx,
    input: Check & {
      requestKey: string
      proof: ClassifierProof
      result: CheckedLocalChoice
    },
  ) => Promise<boolean>
  clear: (
    tx: Tx,
    input: Check & { result: CheckedLocalChoice; boundary: 'delivery' | 'acceptance' },
  ) => Promise<boolean>
}>
export type PreviewServices = Readonly<{
  idGen: () => string
  writerAuthority?: ReplyWriterAuthority
  credentials?: ReplyWebCredentials
  drafting?: LocalDraftingChecks
  clock: () => Date
}>

const previewClaims = z
  .strictObject({
    propertyId: z.uuid(),
    reviewId: z.uuid(),
    input: z.uuid(),
    expected: replyRevisionSchema.strict().nullable(),
    base: z.int().nonnegative(),
    requestKey: z.uuid(),
    selectionId: z.uuid(),
    versions: z.strictObject({
      account: z.int().nonnegative(),
      property: z.int().nonnegative(),
    }),
    propertyVersion: z.int().positive(),
    editor: draftVersionsSchema,
    route: replyLocalReasonSchema,
    choice: localChoiceSchema,
    textDigest: replyWebDigestSchema,
    preparation: z.enum(['automatic', 'explicit']),
    grant: grantSchema.nullable(),
    classifier: classifierSchema.nullable(),
    predecessor: predecessorSchema.nullable(),
  })
  .refine(
    (c) =>
      (c.route === 'explicit_template') === (c.classifier !== null) &&
      (c.route === 'explicit_template' || c.preparation === 'automatic') ===
        (c.grant !== null) &&
      !(c.preparation === 'automatic' && c.expected !== null) &&
      (!c.predecessor ||
        (c.expected !== null && matchesExpectedReply(c.predecessor.reply, c.expected))),
  )
const token = (credentials: ReplyWebCredentials) =>
  credentials.purpose('local-preview-v1', previewClaims)
export const credentialScope = (ctx: AuthContext) => ({
  actorId: ctx.userId,
  organizationId: ctx.organizationId,
})
const unavailable = { status: 'unavailable', reason: 'unavailable' } as const

async function safeToOffer(
  tx: Tx,
  services: PreviewServices,
  input: Check & {
    requestKey: string
    proof: ClassifierProof | null
    result: CheckedLocalChoice
    boundary: 'delivery' | 'acceptance'
  },
) {
  const { result, proof } = input
  if (result.route === 'rating') return proof === null
  if (!services.drafting) return false
  if (result.route === 'explicit_template') {
    if (
      !proof ||
      proof.deadline <= services.clock().getTime() ||
      !(await services.drafting.classifier(tx, { ...input, proof }))
    )
      return false
  } else if (proof) return false
  return services.drafting.clear(tx, input)
}

function offerDigest(facts: DeliveryFacts, result: CheckedLocalChoice) {
  return createHmac('sha256', facts.key)
    .update(
      canonicalizeRfc8785({
        purpose: 'case-template-offer-v1',
        choice: result.choice,
        text: result.text,
      }),
    )
    .digest('hex')
}
/** Only the dedicated classifier's live owner can ask. No grant, text or
 * credential is returned to the browser on this availability check. */
export async function checkFallbackOffer(
  tx: Tx,
  services: PreviewServices,
  current: DeliverySnapshot,
  input: LocalPreparation,
  actor: AuthContext,
) {
  const { facts, reply } = current
  requireEditable(reply, input.expectedReply)
  if (
    !services.drafting ||
    !services.credentials ||
    !input.fallback ||
    !input.originalGrant ||
    !input.expectedVersions ||
    !isDeepStrictEqual(
      input.expectedVersions,
      await editorVersions(tx, facts, services.drafting),
    ) ||
    !isDeepStrictEqual(
      input.originalGrant,
      await services.drafting.grant(tx, { actor, facts }),
    )
  )
    return null
  const result = await chosenLocal(tx, services, current, input)
  if (
    result.status !== 'ready' ||
    result.route !== 'explicit_template' ||
    !(await safeToOffer(tx, services, {
      actor,
      facts,
      requestKey: input.requestKey,
      result,
      proof: input.fallback.proof,
      boundary: 'delivery',
    }))
  )
    return null
  return offerDigest(facts, result)
}
async function chosenLocal(
  tx: Tx,
  services: PreviewServices,
  { facts, reply }: DeliverySnapshot,
  input: LocalPreparation,
) {
  const fallback = input.fallback
  const pinned =
    fallback?.shorter === undefined
      ? undefined
      : await shorterPredecessor(
          tx,
          services.writerAuthority,
          facts,
          reply,
          fallback.languageTag,
          services.clock(),
        )
  if (
    fallback?.shorter !== undefined &&
    (!pinned ||
      pinned.cap !== fallback.shorter ||
      pinned.targetKind !== input.target.kind)
  )
    return unavailable
  return prepareLocalChoice(
    facts,
    input,
    (set) =>
      findLibraryOrder(tx, {
        organizationId: facts.organizationId,
        propertyId: facts.propertyId,
        set,
      }),
    pinned ?? undefined,
  )
}

async function previewAuthority(
  tx: Tx,
  { drafting }: PreviewServices,
  facts: DeliveryFacts,
  input: LocalPreparation,
  actor: AuthContext,
) {
  const needsGrant = input.preparation === 'automatic' || input.fallback !== undefined
  if (
    (needsGrant && (!input.originalGrant || !input.expectedVersions)) ||
    !!input.fallback !== !!input.offer
  )
    return null
  const grant = needsGrant
    ? ((await drafting?.grant(tx, { actor, facts })) ?? null)
    : null
  if (
    (needsGrant && (!grant || grant.authorizedSourceEpoch !== facts.sourceEpoch)) ||
    (input.originalGrant && !isDeepStrictEqual(grant, input.originalGrant))
  )
    return null
  const editor = await editorVersions(tx, facts, drafting)
  if (input.expectedVersions && !isDeepStrictEqual(editor, input.expectedVersions))
    return null
  return { grant, editor }
}

/** Called only after locking and authorising the actual actor and source.
 * A local preview reads the order, never making a reservation. */
export async function issueLocalPreview(
  tx: Tx,
  services: PreviewServices,
  current: DeliverySnapshot,
  input: LocalPreparation,
  actor: AuthContext,
) {
  const { credentials, clock } = services
  const { facts, reply } = current
  requireEditable(reply, input.expectedReply)
  if (!credentials || (input.preparation === 'automatic' && reply)) return unavailable
  const { requestKey } = input
  const authority = await previewAuthority(tx, services, facts, input, actor)
  if (!authority) return unavailable
  const { grant, editor } = authority
  const result = await chosenLocal(tx, services, current, input)
  if (result.status !== 'ready') return result
  if (input.offer && (!input.fallback || offerDigest(facts, result) !== input.offer))
    return unavailable
  const proof = input.fallback?.proof ?? null
  if (
    !(await safeToOffer(tx, services, {
      actor,
      facts,
      requestKey,
      result,
      proof,
      boundary: 'delivery',
    }))
  )
    return unavailable
  const predecessor = await capturePredecessor(tx, credentials, facts, reply, clock())
  const end = Math.min(
    clock().getTime() + REPLY_WEB_CREDENTIAL_MAX_LIFETIME_MS,
    facts.contentExpiresAt.getTime(),
    proof?.deadline ?? Infinity,
  )
  if (end <= (await deliveryTime(tx, services)).getTime()) return unavailable
  const issued = token(credentials).issue({
    scope: credentialScope(actor),
    expiresAt: new Date(end),
    claims: {
      propertyId: facts.propertyId,
      reviewId: facts.reviewId,
      input: facts.replyInputVersion,
      expected: input.expectedReply,
      base: facts.replyStateRevision,
      requestKey,
      selectionId: services.idGen(),
      versions: facts.versions,
      propertyVersion: facts.propertyVersion,
      editor,
      route: result.route,
      choice: result.choice,
      preparation: input.preparation,
      grant,
      classifier: proof,
      predecessor,
      textDigest: credentials.digest('local-preview-text-v1', result.text),
    },
  })
  return {
    status: 'local_preview',
    reason: result.route,
    scenario: result.scenario,
    text: result.text,
    languageTag: result.choice.languageTag,
    target: result.choice.target,
    guestLanguage: result.guestLanguage,
    expiresAt: end,
    credential: issued.credential,
  } as const
}

type PreviewClaims = z.infer<typeof previewClaims>

function checkedPreviewText(
  credentials: ReplyWebCredentials,
  facts: DeliveryFacts,
  input: DeliveryCommand<'accept_local'>,
  c: PreviewClaims,
) {
  if (
    c.propertyId !== facts.propertyId ||
    c.reviewId !== facts.reviewId ||
    c.input !== facts.replyInputVersion ||
    c.requestKey !== input.requestKey ||
    !matchesExpectedReply(c.expected, input.expectedReply) ||
    !credentials.digestMatches('local-preview-text-v1', input.text, c.textDigest)
  )
    changed()
  const result = readLocalChoice(facts, c.route, c.choice)
  if (!result || result.text !== input.text) changed()
  return result
}

// A first acceptance must retain the grant and shortening decision attached
// to this preview. A retry of an already accepted selection checks its row.
async function verifyPreviewAuthority(
  tx: Tx,
  services: PreviewServices,
  { facts, reply }: DeliverySnapshot,
  actor: AuthContext,
  c: PreviewClaims,
  result: CheckedLocalChoice,
) {
  if (c.grant) {
    const grant = await services.drafting?.grant(tx, { actor, facts })
    if (
      !isDeepStrictEqual(c.grant, grant) ||
      c.grant.authorizedSourceEpoch !== facts.sourceEpoch
    )
      changed()
  }
  if (c.choice.shorter !== null) {
    const pinned = await shorterPredecessor(
      tx,
      services.writerAuthority,
      facts,
      reply,
      c.choice.languageTag,
      services.clock(),
    )
    if (
      c.route !== 'explicit_template' ||
      !pinned ||
      pinned.targetKind !== c.choice.target.kind ||
      pinned.cap !== c.choice.shorter ||
      !keepsSigner(facts, result, pinned)
    )
      changed()
  }
}

/** A response lost after commit may be acknowledged by another replica, but
 * only for the exact saved revision. Replaying a committed local selection
 * checks its current local eligibility without borrowing a new AI grant. */
export async function verifyLocalPreview(
  tx: Tx,
  services: PreviewServices,
  current: DeliverySnapshot,
  input: DeliveryCommand<'accept_local'>,
  actor: AuthContext,
) {
  const { credentials, clock } = services
  const { facts, reply } = current
  if (!credentials) changed()
  const proof = token(credentials).redeem({
    scope: credentialScope(actor),
    credential: input.credential,
  })
  if (!proof.ok) changed()
  const { claims: c, expiresAt } = proof
  const result = checkedPreviewText(credentials, facts, input, c)
  const common = {
    predecessor: c.predecessor,
    expiresAt,
    selectionId: c.selectionId,
    result,
  }
  if (reply?.originSelectionId === c.selectionId) {
    if (
      reply.status !== 'draft' ||
      reply.text !== input.text ||
      reply.stateRevision !== (c.expected?.stateRevision ?? 0) + 1 ||
      facts.replyStateRevision !== c.base + 1 ||
      (c.expected && reply.id !== c.expected.id) ||
      !(await savedLocalChoice(tx, facts, reply, clock()))
    )
      changed()
    return { ...common, replay: reply }
  }
  requireEditable(reply, input.expectedReply)
  if (
    c.base !== facts.replyStateRevision ||
    c.propertyVersion !== facts.propertyVersion ||
    !isDeepStrictEqual(c.editor, await editorVersions(tx, facts, services.drafting)) ||
    !isDeepStrictEqual(c.versions, facts.versions)
  )
    changed()
  await verifyPreviewAuthority(tx, services, current, actor, c, result)
  if (
    !(await safeToOffer(tx, services, {
      actor,
      facts,
      requestKey: c.requestKey,
      proof: c.classifier,
      result,
      boundary: 'acceptance',
    }))
  )
    changed()
  const now = await deliveryTime(tx, services)
  validateSourceDeadline(facts, now)
  if (expiresAt <= now) changed()
  return { ...common, replay: null }
}
