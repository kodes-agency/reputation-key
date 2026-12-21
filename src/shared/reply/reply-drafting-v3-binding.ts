import { z } from 'zod/v4'
import { REPLY_DRAFTING_V3 as draft } from '../domain/reply-drafting-v3'
import { SCENARIO_TOPICS, WRITTEN_SCENARIOS } from './reply-scenario-cases'
import { draftingLanguage, replyBodyLanguageSchema } from './reply-drafting-v3'
import { replyRevisionSchema } from './reply-revision'
import { BUILTIN_REPLY_VOICE_LANGUAGE_GROUPS as groups } from '../reply-library/reply-voice-language-groups'

// A predecessor contract may be read only while still pinned here. No new
// profile can implicitly start signing adoptable text by reusing its name.
// Pins cover the v1.4 classifier, v1.6 verifier and v3.16 writer with v3.13 lint.
export const REPLY_WRITER_DIGEST =
  'ed5551fe5321fe7a14af938222829f9d893de4463653143edbae348a09276240'
export const REPLY_CLASSIFIER_DIGEST =
  '7448c6c9ee534657e25f1045893bc792df2973ab918b91947cbb87c4b6e49bdb'

const digest = z.string().regex(/^[0-9a-f]{64}$/u)
const uuid = z.uuid().refine((value) => value === value.toLowerCase())
const positive = z.int().positive()
const nonnegative = z.int().nonnegative()
const safeId = z.string().regex(/^[A-Za-z0-9._:@/-]{1,255}$/u)
const noPart = z.strictObject({ kind: z.literal('omit') })
const directory = z.strictObject({
  kind: z.literal('directory'),
  id: uuid,
  revision: positive,
  form: z.enum(['all', ...groups]),
})
const legacy = z.strictObject({
  kind: z.literal('legacy'),
  source: z.enum(['builtin', 'account', 'property']),
})
const option = nonnegative.max(255)
export const writerFrameSchema = z
  .strictObject({
    rendering: z.literal('scenario-v1'),
    scenario: z.enum(WRITTEN_SCENARIOS),
    topic: z.enum(SCENARIO_TOPICS).nullable(),
    tone: z.enum(['professional', 'friendly', 'casual']).nullable(),
    includeContact: z.boolean().nullable(),
    override: z.enum(WRITTEN_SCENARIOS).nullable(),
    shorter: z.int().min(8).max(80).nullable(),
    versions: z.strictObject({ account: nonnegative, property: nonnegative }),
    effectiveDigest: digest,
    signerDigest: digest,
    contact: z.discriminatedUnion('kind', [noPart, directory, legacy]),
    signer: z.discriminatedUnion('kind', [
      noPart,
      directory,
      legacy,
      z.strictObject({ kind: z.literal('team') }),
    ]),
    indices: z.strictObject({
      opening: z.union([z.literal(0), z.literal(1), z.literal(2)]),
      closing: z.int().min(-1).max(255),
      signOff: option,
      emoji: option,
      contactSentence: option,
    }),
  })
  .refine((value) => value.shorter === null || value.override === null)
export type WriterFrame = z.infer<typeof writerFrameSchema>
const targetKind = z.enum(['property_default', 'review_language'])
const part = z
  .string()
  .min(1)
  .max(1024)
  .refine((t) => t === t.trim() && !/[{}\r\p{Cf}]/u.test(t) && t.normalize('NFKC') === t)
  .nullable()
const scoped = {
  googleConnectionId: uuid,
  baseReply: replyRevisionSchema.strict().nullable(),
  targetKind,
  frame: writerFrameSchema,
}
/** Transient input to the local gateway only. Never part of the SDK payload. */
export const replyWriterAssemblySchema = z
  .strictObject({
    ...scoped,
    privacyMode: z.boolean(),
    emojiAllowed: z.boolean(),
    parts: z.strictObject({
      greeting: part,
      signature: part,
      contact: part,
      closing: part,
      emoji: part,
    }),
  })
  .refine(
    (a) =>
      (a.parts.signature === null) === (a.frame.signer.kind === 'omit') &&
      (a.parts.contact === null) === (a.frame.contact.kind === 'omit') &&
      (a.parts.emoji === null || a.emojiAllowed) &&
      !(a.frame.shorter !== null && a.baseReply === null),
  )
export type ReplyWriterAssembly = z.infer<typeof replyWriterAssemblySchema>

const body = z
  .strictObject({ start: nonnegative.max(4095), end: positive.max(4096) })
  .refine((span) => span.end > span.start)
const checked = {
  operationId: uuid,
  executionPermitId: uuid,
  executionAttempt: z.literal(1),
  profileDigest: z.literal(REPLY_WRITER_DIGEST),
  classifierDigest: z.literal(REPLY_CLASSIFIER_DIGEST),
  writerOperationId: uuid,
  classificationId: uuid,
  decisionId: uuid,
  authorizationLineageId: uuid,
  noticeVersion: safeId,
  noticeDigest: digest,
  googleConnectionId: uuid,
  replyBrandProfileVersion: positive,
  replyBrandDisplayNameDigest: digest,
  frame: writerFrameSchema,
  body,
  targetKind,
  templateGroup: z.enum(groups),
  concreteLanguageTag: replyBodyLanguageSchema,
}
const validPair = (v: {
  templateGroup: string
  concreteLanguageTag: string
  classificationId: string
  writerOperationId: string
  operationId: string
  frame: WriterFrame
}) =>
  draftingLanguage(v.concreteLanguageTag) === v.templateGroup &&
  v.classificationId !== v.operationId &&
  v.classificationId !== v.writerOperationId &&
  [v.frame.signer, v.frame.contact].every(
    (p) => p.kind !== 'directory' || p.form === 'all' || p.form === v.templateGroup,
  )

/** No Guest voice dependency is served. A partial or invented dependency
 * cannot be mistaken for an independently classified decision. */
export const replyWriterOriginSchema = z
  .strictObject({ version: z.literal(5), ...checked })
  .refine(validPair)
export type ReplyWriterOrigin = z.infer<typeof replyWriterOriginSchema>

export const writerProofSchema = z
  .strictObject({
    ...checked,
    version: z.literal('reply-draft-v5'),
    kid: z.string().regex(/^[a-z][a-z0-9._-]{0,31}$/u),
    sourceEpoch: nonnegative,
    sourceRevision: positive,
    replyDraftingEpoch: positive,
    propertyProfileVersion: positive,
    baseReplyStateRevision: nonnegative,
    baseReply: scoped.baseReply,
    replyInputVersion: uuid,
    actorId: safeId,
    organizationId: safeId,
    propertyId: uuid,
    reviewId: uuid,
    requestKey: uuid,
    intentDigest: digest,
    providerDeploymentProfileVersion: z.literal(draft.deployment),
    operationProfileVersion: z.literal(draft.writer.operation),
    promptVersion: z.literal(draft.writer.prompt),
    contract: z.literal(draft.gateway),
    renderedSuggestionDigest: digest,
    issuedAtEpochMillis: positive,
    tokenExpiresAtEpochMillis: positive,
    draftExpiresAtEpochMillis: positive,
  })
  .refine(
    (v) =>
      validPair(v) &&
      v.tokenExpiresAtEpochMillis > v.issuedAtEpochMillis &&
      v.tokenExpiresAtEpochMillis <= v.draftExpiresAtEpochMillis &&
      v.draftExpiresAtEpochMillis - v.issuedAtEpochMillis <= 600_000 &&
      (!v.frame.shorter || !!v.baseReply),
  )
export type ReplyWriterProof = z.infer<typeof writerProofSchema>

export function writerOrigin(v: ReplyWriterProof): ReplyWriterOrigin {
  return replyWriterOriginSchema.parse({
    version: 5,
    operationId: v.operationId,
    executionPermitId: v.executionPermitId,
    executionAttempt: v.executionAttempt,
    profileDigest: v.profileDigest,
    classifierDigest: v.classifierDigest,
    writerOperationId: v.writerOperationId,
    classificationId: v.classificationId,
    decisionId: v.decisionId,
    authorizationLineageId: v.authorizationLineageId,
    noticeVersion: v.noticeVersion,
    noticeDigest: v.noticeDigest,
    googleConnectionId: v.googleConnectionId,
    replyBrandProfileVersion: v.replyBrandProfileVersion,
    replyBrandDisplayNameDigest: v.replyBrandDisplayNameDigest,
    frame: v.frame,
    body: v.body,
    targetKind: v.targetKind,
    templateGroup: v.templateGroup,
    concreteLanguageTag: v.concreteLanguageTag,
  })
}
