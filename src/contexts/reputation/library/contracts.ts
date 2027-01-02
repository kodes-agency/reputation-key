import { replyRevisionSchema } from '#/shared/reply/reply-revision'
import { z } from 'zod/v4'
import type { ScenarioState } from '#/shared/reply-library/scenario-settings'
import {
  scenarioCommandSchema,
  type ScenarioFacts,
  type ScenarioResult,
  type EffectiveScenarioChoice,
} from './scenario-voice.contracts'
import {
  type ReplyVoiceField,
  type ResolvedReplyVoice,
} from '#/shared/reply-library/reply-voice'
import {
  REVIEW_TOPICS_V3,
  type ReviewTopicV3,
} from '#/shared/analysis/review-topic-taxonomy'
import {
  REPLY_TEMPLATE_LANGUAGE_GROUPS,
  type ReplyTemplateLanguageGroup,
} from '#/shared/reply-language-catalogue'
import { replyCommentProblem } from '#/shared/google-provider-control/reply-comment'
import { unknownReplyTemplateSlots } from '../domain/review-rules'
import type { Reply } from '../domain/review-types'
import { checkReplyText, type Finding } from '#/shared/reply-library/reply-checks'

// Google allows 4,096 bytes for the whole reply; the voice adds the greeting, closing,
// contact sentence and signature around a template body.
const TEMPLATE_BODY_MAX_BYTES = 3_500

const REPLY_LIBRARY_FIELD_LIMITS = Object.freeze({
  title: 120,
  /**
   * UTF-16 units: the textarea's `maxLength` and the DB CHECK
   * (`char_length(body) <= 4096`, reply-library.schema.ts). Not the limit a body
   * must meet to be sendable — that is Google's 4,096 UTF-8 bytes, checked in
   * `replyTemplateBodySchema` — and never tighter than it, because no text has
   * fewer UTF-8 bytes than UTF-16 units.
   */
  body: 4096,
})

function supportedSlotsTextSchema(maximum: number, label: string) {
  return z
    .string()
    .max(maximum, `${label} must be ${maximum} characters or fewer`)
    .superRefine((value, ctx) => {
      const unknown = unknownReplyTemplateSlots(value)
      if (unknown.length > 0) {
        ctx.addIssue({
          code: 'custom',
          message: `Unsupported reply template slot: ${unknown.join(', ')}`,
        })
      }
    })
}

const replyTemplateTitleSchema = z
  .string()
  .trim()
  .min(1, 'Template title is required')
  .max(
    REPLY_LIBRARY_FIELD_LIMITS.title,
    `Template title must be ${REPLY_LIBRARY_FIELD_LIMITS.title} characters or fewer`,
  )

const replyTemplateStarSchema = z
  .number()
  .int('Ratings must be whole numbers')
  .min(1, 'Ratings must be between 1 and 5')
  .max(5, 'Ratings must be between 1 and 5')

export const replyTemplateBodySchema = supportedSlotsTextSchema(
  REPLY_LIBRARY_FIELD_LIMITS.body,
  'Template body',
)
  .trim()
  .min(1, 'Template body is required')
  // The body is loaded as a reply comment, and `loadReplyTemplate` refuses one
  // Google cannot take. Checking the same rule on the stored, trimmed body here
  // means a template that saves is one that can load; before, 2,049 Cyrillic
  // letters saved and then never loaded.
  .superRefine((body, ctx) => {
    const problem = replyCommentProblem(body)
    // `empty` is the `.min(1)` issue above, reported once.
    if (problem === null || problem === 'empty') return
    ctx.addIssue({
      code: 'custom',
      message:
        problem === 'too_long'
          ? 'Template body is too long for Google. Shorten it to 4,096 bytes or fewer.'
          : "Template body contains a character Google doesn't accept. Remove any unusual control characters and try again.",
    })
  })

const replyLibraryScopeSchema = z.enum(['account', 'property'])
export const replyLibraryRefSchema = z
  .string()
  .refine(
    (value) =>
      /^builtin:[A-Z][A-Z0-9_-]*$/u.test(value) ||
      /^template:[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(
        value,
      ),
    'Choose a valid reply template',
  )
const replyVoiceFieldSchema = z.enum([
  'useFirstName',
  'privacyMode',
  'greetingStyle',
  'contact',
  'emojiMode',
  'emojiSet',
  'signerName',
  'signerTitle',
  'businessNameShort',
  'visitWordKey',
] satisfies readonly ReplyVoiceField[])

const VOICE_VARIABLE_VALUES: Readonly<Record<string, string>> = Object.freeze({
  business_name: 'Business',
  contact: 'manager@example.test',
  signer_name: 'Manager',
  signer_title: 'General Manager',
  visit_word: 'visit',
})

function voiceTextSchema(maximum: number, label: string, urlMessage?: string) {
  return z
    .string()
    .trim()
    .max(maximum, `${label} must be ${maximum} characters or fewer`)
    .superRefine((value, ctx) => {
      if (value.length === 0) return
      const problem = replyCommentProblem(value)
      if (problem !== null) {
        ctx.addIssue({
          code: 'custom',
          message: `${label} contains text Google does not accept`,
        })
        return
      }
      const checked = value.replaceAll(/\{([a-z_]+)\}/gu, (token, name: string) => {
        return Object.hasOwn(VOICE_VARIABLE_VALUES, name)
          ? VOICE_VARIABLE_VALUES[name]!
          : token
      })
      const { blocks } = checkReplyText({
        text: checked,
        kind: 'final_reply',
        languageGroup: 'en-Latn',
        privacyMode: false,
        emojiAllowed: true,
      })
      if (blocks.length > 0) {
        ctx.addIssue({
          code: 'custom',
          message:
            urlMessage && blocks.some(({ code }) => code === 'url')
              ? urlMessage
              : `${label} contains blocked reply content`,
        })
      }
    })
}

function nullableVoiceTextSchema(maximum: number, label: string, urlMessage?: string) {
  return voiceTextSchema(maximum, label, urlMessage)
    .nullable()
    .transform((value) => value?.trim() || null)
}

const localizedVoiceTextSchema = voiceTextSchema(200, 'Voice wording').min(
  1,
  'Voice wording cannot be blank',
)
const localizedVoiceTextListSchema = z.array(localizedVoiceTextSchema).max(6)

const localizedVoiceOverrideSchema = z
  .object({
    closings: z
      .object({
        positiveText: localizedVoiceTextListSchema.optional(),
        positiveRatingOnly: localizedVoiceTextListSchema.optional(),
        threeStar: localizedVoiceTextListSchema.optional(),
        negative: localizedVoiceTextListSchema.optional(),
      })
      .strict()
      .optional(),
    contactSentences: localizedVoiceTextListSchema.optional(),
    signOffWords: z
      .object({
        positive: localizedVoiceTextListSchema.optional(),
        negative: localizedVoiceTextListSchema.optional(),
      })
      .strict()
      .optional(),
  })
  .strict()

const replyVoiceSetSchema = z
  .object({
    useFirstName: z.boolean().optional(),
    privacyMode: z.boolean().optional(),
    greetingStyle: z
      .object({
        positive: z.enum(['hi', 'hello', 'dear']),
        negative: z.enum(['hi', 'hello', 'dear']),
      })
      .strict()
      .optional(),
    contact: nullableVoiceTextSchema(
      200,
      'Contact',
      'Use an email address or phone number',
    ).optional(),
    emojiMode: z.enum(['off', 'positive']).optional(),
    emojiSet: z.array(voiceTextSchema(16, 'Emoji').min(1)).max(5).optional(),
    signerName: nullableVoiceTextSchema(120, 'Signer name').optional(),
    signerTitle: nullableVoiceTextSchema(120, 'Signer title').optional(),
    businessNameShort: nullableVoiceTextSchema(
      120,
      'Short name for signatures',
    ).optional(),
    visitWordKey: z
      .enum(['visit', 'stay', 'appointment', 'meal', 'trip', 'session'])
      .optional(),
  })
  .strict()

export const getReplyLibraryInputSchema = z
  .object({ propertyId: z.uuid('Choose a valid property') })
  .strict()
export const saveReplyVoiceInputSchema = z
  .object({
    propertyId: z.uuid('Choose a valid property'),
    scope: replyLibraryScopeSchema,
    set: replyVoiceSetSchema,
    reset: z.array(replyVoiceFieldSchema),
    localized: z
      .object({
        'en-Latn': localizedVoiceOverrideSchema.optional(),
        'es-Latn': localizedVoiceOverrideSchema.optional(),
        'bg-Cyrl': localizedVoiceOverrideSchema.optional(),
      })
      .strict()
      .optional(),
    expectedVersion: z.number().int().min(0),
    confirmAccountDefaults: z.literal(true).optional(),
    inheritStyleFromVersion: z.number().int().min(0).optional(),
  })
  .strict()

// Account editing never needs an anchor property. Public names, contacts and
// signatures belong to each property, including when there are no properties yet.
const accountVoiceSet = replyVoiceSetSchema.pick({
  useFirstName: true,
  privacyMode: true,
  greetingStyle: true,
  emojiMode: true,
  emojiSet: true,
  visitWordKey: true,
})
export const accountVoiceFields = accountVoiceSet.keyof().options
export type AccountVoiceField = (typeof accountVoiceFields)[number]
export const saveAccountReplyVoiceSchema = z
  .strictObject({
    expectedVersion: saveReplyVoiceInputSchema.shape.expectedVersion,
    expectedPropertiesRevision: z.string().regex(/^[a-f0-9]{64}$/u),
    confirmAccountDefaults: z.literal(true),
    set: accountVoiceSet,
    localized: saveReplyVoiceInputSchema.shape.localized,
  })
  .refine(
    (value) =>
      Object.keys(value.set).length > 0 ||
      Object.values(value.localized ?? {}).some(
        (locale) =>
          locale?.contactSentences !== undefined ||
          Object.keys(locale?.closings ?? {}).length > 0 ||
          Object.keys(locale?.signOffWords ?? {}).length > 0,
      ),
    'Choose at least one change.',
  )
export type SaveAccountReplyVoice = z.infer<typeof saveAccountReplyVoiceSchema>
export type VoicePropertySummary = Readonly<{
  id: string
  name: string
  fields: readonly AccountVoiceField[]
  languages: readonly string[]
}>
export type AccountReplyVoice = Readonly<{
  voice: ResolvedReplyVoice
  version: number
  propertiesRevision: string
  properties: readonly VoicePropertySummary[]
}>

export const saveReplyVoiceCommandSchema = z.union([
  saveReplyVoiceInputSchema,
  scenarioCommandSchema,
])

const layeredReplyTemplateBodySchema = z
  .string()
  .trim()
  .min(1, 'Template body is required')
  .max(REPLY_LIBRARY_FIELD_LIMITS.body)
  .refine(
    (body) => new TextEncoder().encode(body).byteLength <= TEMPLATE_BODY_MAX_BYTES,
    {
      message:
        'Keep a template under 3,500 bytes so the greeting and signature still fit',
    },
  )
  .superRefine((body, ctx) => {
    const problem = replyCommentProblem(body)
    if (problem === null || problem === 'empty') return
    ctx.addIssue({
      code: 'custom',
      message:
        problem === 'too_long'
          ? 'Template body is too long for Google. Shorten it to 4,096 bytes or fewer.'
          : "Template body contains a character Google doesn't accept.",
    })
  })

const replyTemplateWordingSchema = z
  .object({
    key: z.string().trim().min(1).max(80),
    languageGroup: z.enum(REPLY_TEMPLATE_LANGUAGE_GROUPS),
    body: layeredReplyTemplateBodySchema,
  })
  .strict()

const storedReplyTemplateWordingsSchema = z
  .array(replyTemplateWordingSchema)
  .min(1, 'Add at least one template wording')
const replyTemplateWordingsSchema = z.preprocess<
  z.input<typeof storedReplyTemplateWordingsSchema>,
  typeof storedReplyTemplateWordingsSchema,
  z.input<typeof storedReplyTemplateWordingsSchema>
>(
  (value) =>
    Array.isArray(value)
      ? value.filter(
          (wording) =>
            typeof wording === 'object' &&
            wording !== null &&
            'body' in wording &&
            typeof wording.body === 'string' &&
            wording.body.trim().length > 0,
        )
      : value,
  storedReplyTemplateWordingsSchema,
)

export const saveReplyTemplateInputSchema = z
  .object({
    propertyId: z.uuid('Choose a valid property'),
    scope: replyLibraryScopeSchema,
    base: replyLibraryRefSchema.optional(),
    templateId: z.uuid('Choose a valid template').optional(),
    title: replyTemplateTitleSchema,
    starsMin: replyTemplateStarSchema,
    starsMax: replyTemplateStarSchema,
    reviewKind: z.enum(['text', 'rating_only']),
    topic: z.enum(REVIEW_TOPICS_V3).nullable(),
    // The editor presents paired English/Spanish rows. A language may be left
    // blank; blank rows are UI placeholders, not stored wordings.
    wordings: replyTemplateWordingsSchema,
    expectedVersion: z.number().int().min(1).optional(),
  })
  .strict()
  .superRefine((input, ctx) => {
    if (input.starsMin > input.starsMax) {
      ctx.addIssue({ code: 'custom', path: ['starsMax'], message: 'Invalid star range' })
    }
    const pairs = input.wordings.map(
      ({ key, languageGroup }) => `${key}\0${languageGroup}`,
    )
    if (new Set(pairs).size !== pairs.length) {
      ctx.addIssue({
        code: 'custom',
        path: ['wordings'],
        message: 'Duplicate wording language',
      })
    }
  })

export const setReplyTemplateHiddenInputSchema = z
  .object({
    propertyId: z.uuid('Choose a valid property'),
    scope: replyLibraryScopeSchema,
    ref: replyLibraryRefSchema,
    hidden: z.boolean(),
  })
  .strict()

export const resetReplyTemplateInputSchema = z
  .object({
    propertyId: z.uuid('Choose a valid property'),
    scope: replyLibraryScopeSchema,
    ref: replyLibraryRefSchema,
  })
  .strict()

export const checkReplyDraftInputSchema = z
  // The checker reports length itself (`too_long`); this cap only bounds the request.
  .object({ reviewId: z.uuid(), text: z.string().max(20_000) })
  .strict()

const replyTemplateLanguageTargetSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('property_default') }).strict(),
  z.object({ kind: z.literal('review_language') }).strict(),
])

const readTemplatesSchema = z.strictObject({
  replyInputVersion: z.uuid().optional(),
  reviewId: z.uuid(),
  targetLanguage: replyTemplateLanguageTargetSchema,
})
const inputVersion = z.string().regex(/^[0-9a-f]{64}$/u)
const excludedKeys = z.array(z.string().min(1).max(80)).max(256).optional()
const displayedReply = replyRevisionSchema.strict().nullable()
const previewLibrarySchema = readTemplatesSchema.extend({
  kind: z.literal('preview_library'),
  templateId: replyLibraryRefSchema,
  expectedReply: displayedReply,
  inputVersion,
  excludeWordingKeys: excludedKeys,
})
export const listReplyTemplatesInputSchema = z.union([
  readTemplatesSchema,
  previewLibrarySchema,
])

// The opaque confirmation commits to the exact variant, rendered words and base.
// It cannot be used to approve or publish a reply.
const reviewedLibrarySchema = z.strictObject({
  inputVersion,
  confirmation: z.string().regex(/^v1\.\d{13}\.[a-f0-9]{64}$/u),
  wordingKey: z.string().min(1).max(80),
})
const legacyLoadSchema = readTemplatesSchema.extend({
  expectedReply: displayedReply.optional(),
  templateId: z.union([z.uuid(), replyLibraryRefSchema]),
  excludeWordingKeys: excludedKeys,
})
export const loadReplyTemplateInputSchema = z.union([
  legacyLoadSchema,
  legacyLoadSchema.extend({
    expectedReply: displayedReply,
    templateId: replyLibraryRefSchema,
    reviewed: reviewedLibrarySchema,
  }),
])

export type ReviewedLibraryChoice = z.infer<typeof reviewedLibrarySchema>
export type ReplyTemplatePreviewDto = Readonly<{
  kind: 'preview_library'
  /** Non-authorising match for this exact review, base and selected revision. */
  choiceId: string
  templateRevision: number
  ref: ReplyLibraryRef
  text: string
  languageTag: string
  expectedReply: z.infer<typeof displayedReply>
  bodyOnly: boolean
  unfinished: readonly string[]
  hasAlternativeWording: boolean
  reviewed: ReviewedLibraryChoice
}>

export type ReplyLibraryScope = z.infer<typeof replyLibraryScopeSchema>
export type ReplyLibraryRef = z.infer<typeof replyLibraryRefSchema>
export type GetReplyLibraryInput = z.infer<typeof getReplyLibraryInputSchema>
export type SaveReplyVoiceInput = z.infer<typeof saveReplyVoiceInputSchema>
export type SaveReplyVoiceCommand = z.infer<typeof saveReplyVoiceCommandSchema>
export type SaveReplyTemplateInput = z.infer<typeof saveReplyTemplateInputSchema>
export type SetReplyTemplateHiddenInput = z.infer<
  typeof setReplyTemplateHiddenInputSchema
>
export type ResetReplyTemplateInput = z.infer<typeof resetReplyTemplateInputSchema>
export type CheckReplyDraftInput = z.infer<typeof checkReplyDraftInputSchema>
export type ReplyTemplateLanguageTarget = z.infer<
  typeof replyTemplateLanguageTargetSchema
>
export type ListReplyTemplatesInput = z.infer<typeof listReplyTemplatesInputSchema>
export type LoadReplyTemplateInput = z.infer<typeof loadReplyTemplateInputSchema>

export type ReplyDraftCheckDto = Readonly<{
  blocks: readonly Finding[]
  warnings: readonly Finding[]
  maxSimilarity: number
  similar: boolean
}>

export type ReplyTemplateListItemDto = Readonly<{
  id: ReplyLibraryRef
  title: string
}>

export type ReplyTemplateListResultDto = Readonly<{
  inputVersion?: string
  unavailableReason?: string
  groups: readonly Readonly<{
    languageGroup: ReplyTemplateLanguageGroup
    templates: readonly ReplyTemplateListItemDto[]
  }>[]
  recommendedTemplateId: ReplyLibraryRef | null
  recommendedReason: string | null
}>

/** Private acknowledgement for the requesting composer. It does not depend on
 * template columns remaining on a reply or grant permission to publish. */
export type ReplyTemplateLoadAcknowledgement = Readonly<{
  origin: 'library_load'
  choiceId: string
  successor: import('#/shared/reply/reply-revision').ReplyRevision
  ref: ReplyLibraryRef
  templateRevision: number
  wordingKey: string
  restorationReceipt?: string | null
  predecessor?: 'absent' | 'unchanged' | 'saved'
  warnings?: readonly import('../replies/reply-detail.contracts').ReplyDetailWarningGroup[]
  replyInputVersion?: string
}>

export type LoadedReplyTemplateDto = Reply &
  Readonly<{
    acknowledgement?: ReplyTemplateLoadAcknowledgement
    duplicateCheck: ReplyDraftCheckDto | null
    hasAlternativeWording: boolean
  }>

export type ReplyLibraryTemplateDto = Readonly<{
  ref: ReplyLibraryRef
  layer: 'builtin' | 'account' | 'property'
  revision: number
  title: string
  starsMin: number
  starsMax: number
  reviewKind: 'text' | 'rating_only'
  topic: ReviewTopicV3 | null
  essential: boolean
  wordings: Readonly<
    Partial<
      Record<
        ReplyTemplateLanguageGroup,
        readonly Readonly<{ key: string; body: string }>[]
      >
    >
  >
  status: 'builtin' | 'customized' | 'yours' | 'hidden'
  baseChanged: boolean
}>

export type ReplyLibraryDto = Readonly<{
  voice: ResolvedReplyVoice
  voiceVersion: Readonly<{ account: number; property: number }>
  /** Existing revisions may have no remaining defaults after public details moved. */
  hasAccountDefaults?: boolean
  templates: readonly ReplyLibraryTemplateDto[]
  supportedLanguages: readonly ReplyTemplateLanguageGroup[]
  /** Management state is returned only to an administrator of this property. */
  canManage?: boolean
  /** This Property uses reviewed reply settings and template previews. */
  reviewedReplies?: true
  accountVoice?: ResolvedReplyVoice
  scenarioFacts?: ScenarioFacts
  scenarioState?: ScenarioState
  effectiveScenarios?: readonly EffectiveScenarioChoice[]
  scenarioResult?: ScenarioResult
}>
