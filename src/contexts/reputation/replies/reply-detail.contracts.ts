// Directory blocks attached to a reply: the stored element of the reply's
// detail list and the public warning a manager sees (property-reply-voice
// design, "Repair a contact or signature in a saved draft"). A block keeps
// references and code-point positions only, never the words of the detail.

import { z } from 'zod/v4'
import { GOOGLE_REPLY_COMMENT_MAX_BYTES } from '#/shared/google-provider-control/reply-comment'
import { parseCanonicalReplyLanguageTag } from '#/shared/reply-language-catalogue'
import { SCENARIO_LANGUAGES } from '#/shared/reply-library/scenario-settings'

const REPLY_DETAIL_KINDS = ['contact', 'signer'] as const
export type ReplyDetailKind = (typeof REPLY_DETAIL_KINDS)[number]

const REPLY_DETAIL_STATES = ['attached', 'needs_review'] as const
export type ReplyDetailState = (typeof REPLY_DETAIL_STATES)[number]

/** A reply carries one contact and one signer; the bound leaves room for a flagged predecessor of each. */
export const MAX_REPLY_DETAIL_BLOCKS = 4
/** Fragments and duplicates past this collapse into one span flagged for cleanup. */
export const MAX_REPLY_DETAIL_RANGES = 16
/** A sendable reply has at most this many bytes, so at most this many code points. */
export const MAX_REPLY_DETAIL_OFFSET = GOOGLE_REPLY_COMMENT_MAX_BYTES

const offset = z.int().min(0).max(MAX_REPLY_DETAIL_OFFSET)

/** Half-open, in Unicode code points of the canonical reply text. */
const replyDetailRangeSchema = z
  .strictObject({ start: offset, end: offset })
  .refine((range) => range.start < range.end, 'A detail range is never empty.')
export type ReplyDetailRange = Readonly<{ start: number; end: number }>

/** The confirmed directory form a block was rendered from. Private to the server. */
const replyDetailSourceSchema = z.strictObject({
  entryId: z.uuid(),
  entryRevision: z.int().positive(),
  formKey: z.enum(SCENARIO_LANGUAGES),
})
export type ReplyDetailSource = z.infer<typeof replyDetailSourceSchema>

const languageTag = z
  .string()
  .refine(
    (tag) => parseCanonicalReplyLanguageTag(tag) !== null,
    'Unsupported reply language.',
  )

const replyDetailBlockSchema = z
  .strictObject({
    id: z.uuid(),
    kind: z.enum(REPLY_DETAIL_KINDS),
    /** Null after rights erasure: the warning stays, removal only. */
    source: replyDetailSourceSchema.nullable(),
    /** The full reply tag verified at attachment. Never relabelled. */
    attachedLanguageTag: languageTag,
    state: z.enum(REPLY_DETAIL_STATES),
    ranges: z.array(replyDetailRangeSchema).max(MAX_REPLY_DETAIL_RANGES),
    /** Some carried text may be prose typed in place of the detail. */
    ambiguous: z.boolean(),
  })
  .superRefine((block, ctx) => {
    const ordered = block.ranges.every(
      (range, index) => index === 0 || (block.ranges[index - 1]?.end ?? 0) < range.start,
    )
    if (!ordered)
      ctx.addIssue({ code: 'custom', message: 'Ranges must be merged and sorted.' })
    if (
      block.state === 'attached' &&
      (block.source === null || block.ranges.length !== 1 || block.ambiguous)
    ) {
      ctx.addIssue({
        code: 'custom',
        message: 'An attached block is one exact, sourced range.',
      })
    }
    const group = parseCanonicalReplyLanguageTag(block.attachedLanguageTag)?.templateGroup
    if (
      block.source &&
      block.source.formKey !== 'all' &&
      block.source.formKey !== group
    ) {
      ctx.addIssue({
        code: 'custom',
        message: 'The form key must match the reply language.',
      })
    }
  })
export type ReplyDetailBlock = z.infer<typeof replyDetailBlockSchema>

/** The jsonb array stored on a reply revision. */
export const replyDetailBlocksSchema = z
  .array(replyDetailBlockSchema)
  .max(MAX_REPLY_DETAIL_BLOCKS)
  .refine(
    (blocks) => new Set(blocks.map((block) => block.id)).size === blocks.length,
    'Block IDs must be unique.',
  )
export type ReplyDetailBlocks = readonly ReplyDetailBlock[]

const REPLY_DETAIL_ACTIONS = ['remove', 'reapply'] as const
export type ReplyDetailAction = (typeof REPLY_DETAIL_ACTIONS)[number]

/** One manager decision for one affected block. Offsets never come from the caller. */
const replyDetailDecisionSchema = z.strictObject({
  blockId: z.uuid(),
  action: z.enum(REPLY_DETAIL_ACTIONS),
})
export type ReplyDetailDecision = z.infer<typeof replyDetailDecisionSchema>
export const replyDetailDecisionsSchema = z
  .array(replyDetailDecisionSchema)
  .min(1)
  .max(MAX_REPLY_DETAIL_BLOCKS)

export type ReplyDetailReason =
  /** Text of the block was edited, duplicated, moved or is gone. */
  | 'edited'
  | 'duplicated'
  | 'overlap'
  | 'language_changed'
  | 'retired'
  | 'not_permitted'
  | 'reference_erased'

/** A warning for one block, safe for the manager's browser: no directory references. */
export type ReplyDetailWarningPart = Readonly<{
  blockId: string
  kind: ReplyDetailKind
  attachedLanguageTag: string
  highlights: readonly ReplyDetailRange[]
  /** Nothing of the block remains: the manager confirms its absence. */
  absent: boolean
  /** The carried text may include prose: published edits need it cleaned up first. */
  cleanupRequired: boolean
  reasons: readonly ReplyDetailReason[]
  actions: readonly ReplyDetailAction[]
}>

/** Overlapping parts are decided together. */
export type ReplyDetailWarningGroup = Readonly<{
  blockIds: readonly string[]
  highlights: readonly ReplyDetailRange[]
  parts: readonly ReplyDetailWarningPart[]
}>
