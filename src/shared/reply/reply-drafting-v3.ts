import { z } from 'zod/v4'
import { parseCanonicalReplyLanguageTag } from '../reply-language-catalogue'
import { isBuiltinReplyVoiceLanguageGroup } from '../reply-library/reply-voice-language-groups'
import {
  REPLY_REPAIR_FAULTS,
  orderedReplyRepairFaults,
} from '../domain/reply-drafting-v3'
import { scenarioSettingsSchema } from '../reply-library/scenario-settings'

export function draftingLanguage(tag: string) {
  const language = parseCanonicalReplyLanguageTag(tag)
  return language && isBuiltinReplyVoiceLanguageGroup(language.templateGroup)
    ? language.templateGroup
    : null
}

export const replyBodyLanguageSchema = z
  .string()
  .max(11)
  .refine((tag) => draftingLanguage(tag) !== null)

export const replyDraftingV3OutputSchema = z.strictObject({
  languageCode: replyBodyLanguageSchema,
  replyText: z.string().trim().min(24).max(1_200),
  mainPoint: z
    .array(z.int().min(1).max(10_000))
    .min(1)
    .max(2)
    .refine((refs) => refs.length === 1 || refs[0]! < refs[1]!),
})

export type ReplyDraftingV3Output = z.infer<typeof replyDraftingV3OutputSchema>

const options = scenarioSettingsSchema.shape
export const replyBodyStyleSchema = z.strictObject({
  register: options.register.unwrap(),
  detail: options.detail.unwrap(),
  opening: options.opening.unwrap(),
  order: options.order.unwrap().nullable(),
  length: options.length.unwrap(),
  variety: options.variety.unwrap(),
})
export const replyRepairFaultsSchema = z
  .array(z.enum(REPLY_REPAIR_FAULTS))
  .min(1)
  .max(REPLY_REPAIR_FAULTS.length)
  .refine(orderedReplyRepairFaults)
