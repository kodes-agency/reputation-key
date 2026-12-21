import { z } from 'zod/v4'
import rawCaseTemplates from './case-templates-v1.json'
import rawRatingReplies from './rating-replies-v1.json'
import rawShortReplies from './short-reply-patterns-v1.json'
import type { WrittenScenario } from '../reply/reply-scenario-cases'
import { BUILTIN_REPLY_LIBRARY } from './builtin-library'
import type { BodyStyle } from './scenario-settings'
import {
  BUILTIN_REPLY_VOICE_LANGUAGE_GROUPS,
  type BuiltinReplyVoiceLanguageGroup,
} from './reply-voice-language-groups'

// The catalogue can only declare values it knows. A register, opening or case added
// to the settings later matches no entry here, so it yields no local reply rather than
// an unreviewed one.
const REGISTERS = [
  'formal',
  'neutral',
  'conversational',
] as const satisfies readonly BodyStyle['register'][]
const OPENINGS = [
  'regret',
  'thanks',
  'acknowledgement',
  'neutral',
] as const satisfies readonly BodyStyle['opening'][]
const ORDERS = ['issue_first', 'praise_first'] as const satisfies readonly NonNullable<
  BodyStyle['order']
>[]
const CASES = [
  'serious',
  'money',
  'complaint',
  'mixed',
  'praise_with_issue',
  'praise',
  'unclear',
] as const satisfies readonly WrittenScenario[]

export type LocalReplyRegister = (typeof REGISTERS)[number]
export type LocalReplyOpening = (typeof OPENINGS)[number]
export type LocalReplyOrder = (typeof ORDERS)[number]

/**
 * One reviewed wording in one language. `named` is the complete version with a
 * `{first_name}` slot; `text` is its unnamed equivalent. `provisional` wording still
 * awaits the owner's copy review before activation.
 */
export type LocalWording = Readonly<{
  text: string
  named: string | null
  review: 'approved' | 'provisional'
}>
export type LocalWordings = Readonly<
  Partial<Record<BuiltinReplyVoiceLanguageGroup, LocalWording>>
>

type Entry = Readonly<{ id: string; revision: number; text: LocalWordings }>
type Styled = Entry &
  Readonly<{
    registers: readonly LocalReplyRegister[]
    openings: readonly LocalReplyOpening[]
  }>

export type RatingWording = Entry & Readonly<{ stars: readonly number[] }>
export type RatingBody = Styled & Readonly<{ stars: readonly number[] }>
export type ShortPhrase = Readonly<{
  id: string
  case: WrittenScenario
  /** Whether the phrase names a point a specific reply can mention. */
  point: boolean
  forms: Readonly<Partial<Record<BuiltinReplyVoiceLanguageGroup, readonly string[]>>>
}>
export type PhraseResponse = RatingBody &
  Readonly<{ phrases: readonly string[]; detail: BodyStyle['detail'] }>
export type CaseTemplate = Styled &
  Readonly<{ case: WrittenScenario; order: LocalReplyOrder | null }>

export type LocalReplyCatalogue = Readonly<{
  ratingBodies: readonly RatingBody[]
  invitations: readonly RatingWording[]
  closings: readonly RatingWording[]
  phrases: readonly ShortPhrase[]
  phraseResponses: readonly PhraseResponse[]
  caseTemplates: readonly CaseTemplate[]
}>

const authoredSchema = z
  .object({
    text: z.string().min(1),
    named: z.string().includes('{first_name}').optional(),
    review: z.enum(['approved', 'provisional']),
  })
  .strict()
const builtinSchema = z.object({ builtin: z.string().regex(/^RO[1-5]\/\d+$/u) }).strict()
const wordingSchema = z.union([authoredSchema, builtinSchema])
const textsSchema = z.partialRecord(
  z.enum(BUILTIN_REPLY_VOICE_LANGUAGE_GROUPS),
  wordingSchema,
)
const starsSchema = z.array(z.number().int().min(1).max(5)).min(1)
const entryShape = {
  id: z.string().min(1),
  revision: z.number().int().positive(),
  text: textsSchema,
}
const styledShape = {
  ...entryShape,
  registers: z.array(z.enum(REGISTERS)).min(1),
  openings: z.array(z.enum(OPENINGS)).min(1),
}
const ratingWordingSchema = z.object({ ...entryShape, stars: starsSchema }).strict()

const ratingSchema = z
  .object({
    version: z.literal('rating-replies-v1'),
    bodies: z.array(z.object({ ...styledShape, stars: starsSchema }).strict()),
    invitations: z.array(ratingWordingSchema),
    closings: z.array(ratingWordingSchema),
  })
  .strict()
const shortSchema = z
  .object({
    version: z.literal('short-reply-patterns-v1'),
    phrases: z.array(
      z
        .object({
          id: z.string().min(1),
          case: z.enum(CASES),
          point: z.boolean(),
          forms: z.partialRecord(
            z.enum(BUILTIN_REPLY_VOICE_LANGUAGE_GROUPS),
            z.array(z.string().min(1)).min(1),
          ),
        })
        .strict(),
    ),
    responses: z.array(
      z
        .object({
          ...styledShape,
          stars: starsSchema,
          phrases: z.array(z.string().min(1)).min(1),
          detail: z.enum(['specific', 'brief']),
        })
        .strict(),
    ),
  })
  .strict()
const caseSchema = z
  .object({
    version: z.literal('case-templates-v1'),
    templates: z.array(
      z
        .object({
          ...styledShape,
          case: z.enum(CASES),
          order: z.enum(ORDERS).nullable(),
        })
        .strict(),
    ),
  })
  .strict()

type RawWordings = z.infer<typeof textsSchema>

/** Reused built-in wording is owner-approved; only English and Spanish exist there. */
function builtinText(reference: string, group: BuiltinReplyVoiceLanguageGroup): string {
  const [key, wordingKey] = reference.split('/')
  const template = BUILTIN_REPLY_LIBRARY.templates.find(
    (candidate) => candidate.key === key && candidate.reviewKind === 'rating_only',
  )
  const wording = template?.wordings.find((candidate) => candidate.key === wordingKey)
  if (wording === undefined || (group !== 'en-Latn' && group !== 'es-Latn')) {
    throw new Error(
      `Local reply catalogue names a missing built-in wording: ${reference}`,
    )
  }
  return wording.text[group]
}

function resolveWordings(raw: RawWordings): LocalWordings {
  return Object.freeze(
    Object.fromEntries(
      BUILTIN_REPLY_VOICE_LANGUAGE_GROUPS.flatMap((group) => {
        const value = raw[group]
        if (value === undefined) return []
        const wording: LocalWording =
          'builtin' in value
            ? { text: builtinText(value.builtin, group), named: null, review: 'approved' }
            : { text: value.text, named: value.named ?? null, review: value.review }
        return [[group, Object.freeze(wording)]]
      }),
    ),
  )
}

function requireUnique(label: string, keys: readonly string[]): void {
  const seen = new Set<string>()
  for (const key of keys) {
    if (seen.has(key)) throw new Error(`Local reply catalogue repeats ${label}: ${key}`)
    seen.add(key)
  }
}

/** Folds case, spacing, one closing `.` or `!` and an opening `¡`; keeps every other mark. */
export function normalizePhrase(
  text: string,
  group: BuiltinReplyVoiceLanguageGroup,
): string {
  return text
    .normalize('NFC')
    .replaceAll(/\s+/gu, ' ')
    .trim()
    .replace(/^¡/u, '')
    .replace(/[.!]$/u, '')
    .trim()
    .toLocaleLowerCase(group.slice(0, 2))
}

function loadCatalogue(): LocalReplyCatalogue {
  const rating = ratingSchema.parse(rawRatingReplies)
  const short = shortSchema.parse(rawShortReplies)
  const cases = caseSchema.parse(rawCaseTemplates)
  const withText = <T extends { text: RawWordings }>(entry: T) =>
    Object.freeze({ ...entry, text: resolveWordings(entry.text) })

  const catalogue: LocalReplyCatalogue = Object.freeze({
    ratingBodies: rating.bodies.map(withText),
    invitations: rating.invitations.map(withText),
    closings: rating.closings.map(withText),
    phrases: short.phrases.map((phrase) => Object.freeze(phrase)),
    phraseResponses: short.responses.map(withText),
    caseTemplates: cases.templates.map(withText),
  })

  requireUnique(
    'a wording ID',
    [
      ...catalogue.ratingBodies,
      ...catalogue.invitations,
      ...catalogue.closings,
      ...catalogue.phraseResponses,
      ...catalogue.caseTemplates,
    ].map((entry) => entry.id),
  )
  requireUnique(
    'a phrase ID',
    catalogue.phrases.map((phrase) => phrase.id),
  )
  requireUnique(
    'a phrase form',
    catalogue.phrases.flatMap((phrase) =>
      BUILTIN_REPLY_VOICE_LANGUAGE_GROUPS.flatMap((group) =>
        (phrase.forms[group] ?? []).map(
          (form) => `${group}:${normalizePhrase(form, group)}`,
        ),
      ),
    ),
  )
  // One offer or none: each case has at most one checked template per language.
  requireUnique(
    'a case template language',
    catalogue.caseTemplates.flatMap((entry) =>
      Object.keys(entry.text).map((group) => `${entry.case}:${group}`),
    ),
  )
  const phraseIds = new Set(catalogue.phrases.map((phrase) => phrase.id))
  for (const response of catalogue.phraseResponses) {
    const unknown = response.phrases.find((id) => !phraseIds.has(id))
    if (unknown !== undefined) {
      throw new Error(`Local reply ${response.id} answers an unknown phrase: ${unknown}`)
    }
  }
  return catalogue
}

export const LOCAL_REPLY_CATALOGUE: LocalReplyCatalogue = loadCatalogue()
