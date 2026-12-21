import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod/v4'
import {
  mapReplyLanguageMetadata,
  parseCanonicalReplyLanguageTag,
  type ConcreteReplyLanguage,
} from '#/shared/reply-language-catalogue'
import { BUILTIN_REPLY_LIBRARY_VERSION } from '#/shared/reply-library/builtin-library'
import type { ReplyRotationChoices } from '#/shared/reply-library/render-reply'
import { isReviewError } from '../domain/review-errors'
import type { StarRating } from '../domain/review-types'
import { frameIndicesSchema } from '../replies/local-reply-choice.server'
import {
  ordinaryReplyTargetSchema,
  replyTagSchema,
} from '../replies/reply-delivery.contracts'
import type { DeliveryFacts } from '../replies/reply-delivery-snapshot.server'
import type { EffectiveFrame } from '../replies/reply-detail-authority.server'
import { replyLibraryRefSchema, type ReplyTemplateLanguageTarget } from './contracts'
import { frameOptions, type RotationChoice } from './library-rotation.server'
import type { ReplyLibrarySnapshot } from './reply-library-repository.port.server'
import {
  renderTemplate,
  templateOptions,
  type TemplateSelection,
} from './template-options.server'

const MAX_INT = 2_147_483_647
const revision = z.int().min(1).max(MAX_INT)
const counter = z.int().min(0).max(MAX_INT)
const identitySchema = z.discriminatedUnion('layer', [
  z.strictObject({
    layer: z.literal('builtin'),
    ref: replyLibraryRefSchema,
    revision,
    catalogue: z.literal(BUILTIN_REPLY_LIBRARY_VERSION),
  }),
  z.strictObject({
    layer: z.enum(['account', 'property']),
    ref: replyLibraryRefSchema,
    revision,
    templateId: z.guid(),
    revisionId: z.guid(),
  }),
])

/**
 * The expiring `library_load` record. It holds the exact revision, target and
 * wording, and for a rating alone the approved outer parts. Never the words,
 * title, voice, star, actor or any other data a later read must recompute.
 */
export const libraryLoadChoiceSchema = z
  .strictObject({
    version: z.literal(1),
    identity: identitySchema,
    target: ordinaryReplyTargetSchema,
    languageTag: replyTagSchema,
    languageGroup: z.string().min(1).max(35),
    wordingKey: z.string().min(1).max(80),
    inputVersion: z.guid(),
    frame: z
      .strictObject({
        digest: z.string().regex(/^[a-f0-9]{64}$/u),
        versions: z.strictObject({ account: counter, property: counter }),
        indices: frameIndicesSchema,
      })
      .nullable(),
    brandVersion: counter,
  })
  .refine(
    (choice) =>
      parseCanonicalReplyLanguageTag(choice.languageTag)?.templateGroup ===
      choice.languageGroup,
  )
export type LibraryLoadChoice = z.infer<typeof libraryLoadChoiceSchema>

export type CheckedLibraryLoad = Readonly<{
  text: string
  choice: LibraryLoadChoice
  frame: EffectiveFrame | null
  rotation: RotationChoice[]
  selection: TemplateSelection
}>

type Kind = 'text' | 'rating_only'
type Indices = z.infer<typeof frameIndicesSchema>
const FRAME_FIELDS = frameIndicesSchema.keyof().options

const isStarRating = (value: number): value is StarRating =>
  Number.isInteger(value) && value >= 1 && value <= 5

/** The same eligible source as the manual library, read from the locked facts. */
function sourceKind(facts: DeliveryFacts, snapshot: ReplyLibrarySnapshot): Kind | null {
  if (
    snapshot.sourceEpoch !== facts.sourceEpoch ||
    facts.versions.account !== (snapshot.accountVoice?.version ?? 0) ||
    facts.versions.property !== (snapshot.propertyVoice?.version ?? 0) ||
    !isStarRating(facts.rating) ||
    !facts.key.length
  )
    return null
  if (facts.originalStatus === 'original_present' && facts.original?.trim()) return 'text'
  if (facts.originalStatus === 'no_comment' && facts.original === null)
    return 'rating_only'
  return null
}

/**
 * Exact where metadata or the property decides. Only a written review with no
 * guest metadata, or with metadata the detector refused in favour of the
 * property, depends on detection: keep that tag for the unchanged input.
 */
function targetLanguage(
  facts: DeliveryFacts,
  snapshot: ReplyLibrarySnapshot,
  kind: Kind,
  choice: Pick<LibraryLoadChoice, 'target' | 'languageTag' | 'inputVersion'>,
): ConcreteReplyLanguage | null {
  const { target, languageTag: tag } = choice
  const language = parseCanonicalReplyLanguageTag(tag)
  if (language?.tag !== tag) return null
  const property =
    snapshot.defaultReplyLanguage === null
      ? null
      : (parseCanonicalReplyLanguageTag(snapshot.defaultReplyLanguage)?.tag ?? null)
  const metadata = mapReplyLanguageMetadata(facts.reviewLanguage)
  if (
    target.kind === 'property_default' ||
    kind === 'rating_only' ||
    metadata.status !== 'supported'
  )
    return property === tag ? language : null
  const guest = metadata.language?.tag ?? null
  if (guest === tag) return language
  if (choice.inputVersion !== facts.replyInputVersion) return null
  return guest === null || property === tag ? language : null
}

function frameChoices(
  frame: EffectiveFrame,
  indices: Indices,
): Required<ReplyRotationChoices> | null {
  for (const field of FRAME_FIELDS) {
    const count = frame.optionCounts[field]
    const index = indices[field]
    if (count < 2 ? index !== 0 : index >= count) return null
  }
  return { ...indices, includeContact: frame.resolved.contact !== null }
}

function rotationFor(
  facts: DeliveryFacts,
  wording: RotationChoice,
  frame: EffectiveFrame | null,
  indices: Indices | null,
): RotationChoice[] {
  if (!frame || !indices) return [wording]
  // Orders follow the current voice versions, as the next selection reads them.
  const parts = FRAME_FIELDS.flatMap((field) => {
    const count = frame.optionCounts[field]
    if (count < 2) return []
    const set = frameOptions(
      facts.versions,
      frame.resolved.scope.scenario,
      frame.resolved.languageGroup,
      field,
      count,
    )
    return [{ set, option: String(indices[field]) }]
  })
  return [wording, ...parts]
}

function render(...args: Parameters<typeof renderTemplate>) {
  try {
    return renderTemplate(...args)
  } catch (error) {
    if (isReviewError(error) && error.code === 'invalid_input') return null
    throw error
  }
}

/**
 * Revalidate a saved library load against the locked snapshot. Rechecks the
 * exact revision and wording with no rotation read or next choice. A rating
 * frame is recomputed under its stored versions, so only a change to its
 * effective parts retires it.
 */
export function readLibraryLoadChoice(
  facts: DeliveryFacts,
  snapshot: ReplyLibrarySnapshot,
  value: unknown,
): CheckedLibraryLoad | null {
  const parsed = libraryLoadChoiceSchema.safeParse(value)
  if (!parsed.success) return null
  const choice = parsed.data
  const kind = sourceKind(facts, snapshot)
  if (
    !kind ||
    (kind === 'text') !== (choice.frame === null) ||
    choice.brandVersion !== facts.brandVersion ||
    !isStarRating(facts.rating)
  )
    return null
  const language = targetLanguage(facts, snapshot, kind, choice)
  if (!language) return null
  const input = {
    review: {
      id: facts.reviewId,
      organizationId: facts.organizationId,
      propertyId: facts.propertyId,
      rating: facts.rating,
      reviewerName: facts.reviewerDisplayName,
    },
    snapshot,
    language,
    kind,
    key: facts.key,
    ...(choice.frame ? { frameVersions: choice.frame.versions } : {}),
  }
  const option = templateOptions(input).find((item) =>
    isDeepStrictEqual(item.identity, choice.identity),
  )
  if (!option || !option.wordings.some((w) => w.key === choice.wordingKey)) return null
  const { frame } = option
  if (frame && frame.version !== choice.frame?.digest) return null
  const indices = choice.frame?.indices ?? null
  const choices = frame && indices ? frameChoices(frame, indices) : null
  if (frame && !choices) return null
  const selection = render(input, option, choice.wordingKey, choices)
  if (!selection || selection.languageTag !== choice.languageTag) return null
  const wording = { set: option.wordingSet, option: choice.wordingKey }
  return {
    text: selection.text,
    choice,
    frame,
    rotation: rotationFor(facts, wording, frame, indices),
    selection,
  }
}

/** Record a server-made selection only when it reads back identically. */
export function makeLibraryLoadChoice(
  facts: DeliveryFacts,
  snapshot: ReplyLibrarySnapshot,
  selection: TemplateSelection,
  target: ReplyTemplateLanguageTarget,
): LibraryLoadChoice | null {
  const { choices, voice } = selection
  const candidate = {
    version: 1,
    identity: selection.identity,
    target,
    languageTag: selection.languageTag,
    languageGroup: parseCanonicalReplyLanguageTag(selection.languageTag)?.templateGroup,
    wordingKey: selection.wordingKey,
    inputVersion: facts.replyInputVersion,
    frame:
      voice && choices
        ? {
            digest: voice.digest,
            versions: selection.versions,
            indices: {
              contactSentence: choices.contactSentence,
              closing: choices.closing,
              signOff: choices.signOff,
              emoji: choices.emoji,
            },
          }
        : null,
    brandVersion: facts.brandVersion,
  }
  const parsed = libraryLoadChoiceSchema.safeParse(candidate)
  if (!parsed.success) return null
  const checked = readLibraryLoadChoice(facts, snapshot, parsed.data)
  return checked && isDeepStrictEqual(checked.selection, selection) ? parsed.data : null
}
