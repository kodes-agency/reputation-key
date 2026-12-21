import { z } from 'zod/v4'
import { replyRevisionSchema } from './reply-revision'
import { WRITTEN_SCENARIOS } from './reply-scenario-cases'
import {
  replyCommentProblem,
  GOOGLE_REPLY_COMMENT_MAX_BYTES,
} from '../google-provider-control/reply-comment'
import { BUILTIN_REPLY_VOICE_LANGUAGE_GROUPS } from '../reply-library/reply-voice-language-groups'
import { parseCanonicalReplyLanguageTag } from '../reply-language-catalogue'

export const replyTagSchema = z
  .string()
  .refine((tag) => parseCanonicalReplyLanguageTag(tag)?.tag === tag)
export const ordinaryReplyTargetSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('review_language') }),
  z.strictObject({ kind: z.literal('property_default') }),
])
// The exact group is the complete explicit target. Never generalise a supplied region.
export const localReplyTargetSchema = z.discriminatedUnion('kind', [
  ...ordinaryReplyTargetSchema.options,
  z.strictObject({
    kind: z.literal('explicit'),
    tag: z
      .enum(BUILTIN_REPLY_VOICE_LANGUAGE_GROUPS)
      .refine((tag) => parseCanonicalReplyLanguageTag(tag)?.tag === tag),
  }),
])
export const replyToneSchema = z.enum(['friendly', 'professional', 'casual'])
export type ReplyTarget = z.infer<typeof localReplyTargetSchema>
export type ReplyDeliveryOptions = Readonly<{
  target: ReplyTarget
  tone?: z.infer<typeof replyToneSchema>
  includeContact?: boolean
}>
export const replyLocalReasonSchema = z.enum([
  'rating',
  'short_phrase',
  'explicit_template',
])
export type LocalReason = z.infer<typeof replyLocalReasonSchema>

export const displayedReplySchema = z.strictObject({
  reviewId: z.uuid(),
  propertyId: z.uuid(),
  replyInputVersion: z.uuid(),
  expectedReply: replyRevisionSchema.strict().nullable(),
})
export type DisplayedReply = z.infer<typeof displayedReplySchema>

// No source words, actor, caller-selected case evidence or work budget.
// Every command carries the same immutable intent. Promotion changes the
// admission lane alone, never the grant attached to a background start.
const version = z.string().regex(/^[a-f0-9]{64}$/u)
const versions = {
  voiceVersion: version,
  profileVersion: version,
  catalogueVersion: version,
}
export const draftVersionsSchema = z.strictObject(versions)
export type DraftVersions = z.infer<typeof draftVersionsSchema>
const written = z.enum(WRITTEN_SCENARIOS)
const session = z.strictObject({
  v: z.literal(3),
  ...displayedReplySchema.shape,
  ...versions,
  observedCycle: z.int().nonnegative().nullable(),
  requestKey: z.uuid(),
  target: localReplyTargetSchema,
  targetTag: replyTagSchema.nullable(),
  preparation: z.enum(['explicit', 'automatic']),
  trigger: z.enum([
    'draft',
    'try_again',
    'shorter',
    'tone',
    'language',
    'override',
    'contact',
  ]),
  override: written.optional(),
  tone: replyToneSchema.optional(),
  includeContact: z.boolean().optional(),
})
const subscriber = {
  nonce: z.string().regex(/^[A-Za-z0-9_-]{16,128}$/u),
  generation: z.int().positive(),
}
const base = session.extend(subscriber)
const initial = base.extend({ generation: z.literal(1) })
export const draftCommandSchema = z
  .discriminatedUnion('kind', [
    initial.extend({ kind: z.literal('start') }),
    initial.extend({ kind: z.literal('join') }),
    base.extend({ kind: z.literal('reattach'), generation: z.int().min(2) }),
    base.extend({ kind: z.literal('promote') }),
    base.extend({ kind: z.literal('choose_template'), position: z.literal(0) }),
    base.extend({ kind: z.literal('detach') }),
  ])
  .refine(
    (s) =>
      (s.expectedReply === null) === (s.observedCycle === null) &&
      (s.target.kind !== 'explicit' || s.target.tag === s.targetTag) &&
      (s.target.kind !== 'property_default' || s.targetTag !== null) &&
      (s.trigger !== 'shorter' ||
        (s.expectedReply !== null && !s.override && s.target.kind !== 'explicit')) &&
      (s.trigger !== 'override' || !!s.override) &&
      (s.trigger !== 'contact' || s.includeContact !== undefined) &&
      (s.trigger !== 'tone' || !!s.tone) &&
      (s.preparation !== 'automatic' ||
        (s.trigger === 'draft' &&
          s.expectedReply === null &&
          !s.override &&
          !s.tone &&
          s.includeContact === undefined &&
          s.target.kind !== 'explicit')),
  )
export type DraftSession = z.infer<typeof session>
export type DraftCommand = z.infer<typeof draftCommandSchema>
export type DraftStart = Extract<DraftCommand, { kind: 'start' }>
export type DraftAttachment = Extract<
  DraftCommand,
  { kind: 'start' | 'join' | 'reattach' }
>

const progress = z.strictObject({
  status: z.literal('progress'),
  step: z.enum(['reading', 'waiting', 'writing', 'checking', 'template_choice']),
})
const control = z.strictObject({
  status: z.literal('control'),
  ...subscriber,
  state: z.enum([
    'attached',
    'promoted',
    'detached',
    'template_available',
    'in_progress',
    'unavailable',
  ]),
})
const end = z.strictObject({
  status: z.enum(['cancelled', 'deferred', 'unavailable']),
  reason: z.enum([
    'unavailable',
    'changed',
    'choose_language',
    'phrase_opening_unavailable',
    'phrase_style_unavailable',
    'shorter_unavailable',
    'in_progress',
    'expired',
    'cancelled',
    'deferred',
    'review_required',
  ]),
  retryAt: z.int().positive().optional(),
})
const preview = {
  ...versions,
  replyInputVersion: z.uuid(),
  languageTag: replyTagSchema,
  guestLanguage: replyTagSchema.nullable(),
  text: z
    .string()
    .min(1)
    .max(GOOGLE_REPLY_COMMENT_MAX_BYTES)
    .refine((t) => !replyCommentProblem(t)),
  expiresAt: z.int().positive(),
  credential: z
    .string()
    .regex(/^rv1\.[A-Za-z0-9_.-]+$/u)
    .max(16_384),
}
const writtenResult = z
  .strictObject({
    ...preview,
    status: z.literal('writer_preview'),
    target: ordinaryReplyTargetSchema,
    scenario: written,
    overrides: z.array(written).max(WRITTEN_SCENARIOS.length - 1),
  })
  .refine(
    (value) =>
      value.credential.startsWith('rv1.writer-preview-v1.') &&
      (value.target.kind !== 'review_language' ||
        value.languageTag === value.guestLanguage) &&
      !value.overrides.includes(value.scenario) &&
      new Set(value.overrides).size === value.overrides.length,
  )
const localResult = z
  .strictObject({
    ...preview,
    status: z.literal('local_preview'),
    target: localReplyTargetSchema,
    scenario: z.enum([
      ...WRITTEN_SCENARIOS,
      'stars_1_2',
      'stars_3',
      'stars_4_5',
      'star_1',
      'star_2',
      'star_4',
      'star_5',
    ]),
    reason: replyLocalReasonSchema,
    overrides: z.array(written).length(0),
  })
  .refine(
    (value) =>
      value.credential.startsWith('rv1.local-preview-v1.') &&
      (value.target.kind !== 'explicit' ||
        (value.languageTag === value.target.tag &&
          value.reason !== 'explicit_template')) &&
      (value.reason === 'rating'
        ? value.guestLanguage === null && !written.safeParse(value.scenario).success
        : written.safeParse(value.scenario).success),
  )
const terminal = [writtenResult, localResult, end] as const
const results = [control, ...terminal] as const
export const draftTerminalSchema = z.discriminatedUnion('status', terminal)
export const draftResultSchema = z.discriminatedUnion('status', results)
export const draftEventSchema = z.discriminatedUnion('status', [progress, ...results])
export const draftStreamFrameSchema = z.strictObject({
  v: z.literal(3),
  sequence: z.int().positive(),
  event: draftEventSchema,
})
export type DraftProgress = z.infer<typeof progress>
export type DraftControl = z.infer<typeof control>
export type DraftEnd = z.infer<typeof end>
export type DraftTerminal = z.infer<typeof draftTerminalSchema>
export type DraftPreview = Extract<
  DraftTerminal,
  { status: 'writer_preview' | 'local_preview' }
>
export type DraftResult = z.infer<typeof draftResultSchema>
export type DraftEvent = z.infer<typeof draftEventSchema>
export type DraftStreamFrame = z.infer<typeof draftStreamFrameSchema>
