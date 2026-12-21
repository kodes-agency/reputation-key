import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod/v4'
import { sha256Hex } from '#/shared/domain/sha256'
import {
  MIN_REPLY_LANGUAGE_LETTERS_V1,
  mapReplyLanguageMetadata,
  parseCanonicalReplyLanguageTag,
} from '#/shared/reply-language-catalogue'
import {
  SCENARIO_TOPICS,
  WRITTEN_SCENARIOS,
  type ScenarioTopic,
  type WrittenScenario,
} from '#/shared/reply/reply-scenario-cases'
import { LOCAL_REPLY_CATALOGUE } from '#/shared/reply-library/local-reply-catalogue'
import {
  matchShortPhrase,
  bodyWordCount,
  chooseLocalBody,
  type LocalBodyInput,
} from '#/shared/reply-library/local-replies'
import { BUILTIN_REPLY_VOICE_LANGUAGE_GROUPS } from '#/shared/reply-library/reply-voice-language-groups'
import { renderScenarioReply } from '#/shared/reply-library/scenario-reply'
import { inSentenceName } from '#/shared/reply-library/scenario-reply-parts'
import {
  buildScenarioFrame,
  scenarioSignerDigest,
} from '../library/scenario-frame.server'
import type { LibraryOptionSet, RotationChoice } from '../library/library-rotation.server'
import type { AiReviewOriginalStatus } from '../reviews/ai-review-source.port.server'
import {
  localReplyTargetSchema,
  replyTagSchema,
  replyToneSchema,
  type ReplyTarget,
  type ReplyDeliveryOptions,
  type LocalReason,
} from './reply-delivery.contracts'
import {
  renderedDetailReferences,
  type EffectiveFrame,
} from './reply-detail-authority.server'

export type LocalReplyFacts = Pick<
  Parameters<typeof buildScenarioFrame>[0],
  | 'organizationId'
  | 'propertyId'
  | 'versions'
  | 'key'
  | 'rating'
  | 'state'
  | 'voice'
  | 'propertyName'
> &
  Readonly<{
    brandVersion: number
    reviewerDisplayName: string | null
    original: string | null
    originalStatus: AiReviewOriginalStatus
    reviewLanguage: string | null
    propertyLanguage: string | null
  }>

export function decideReplyRoute(facts: LocalReplyFacts) {
  if (facts.originalStatus === 'no_comment' && facts.original === null)
    return { kind: 'rating' } as const
  if (facts.originalStatus !== 'original_present' || !facts.original?.trim())
    return { kind: 'manual' } as const
  const phrase = matchShortPhrase(facts.original)
  if (phrase) return { kind: 'short_phrase', phrase } as const
  return (facts.original.match(/\p{Letter}/gu)?.length ?? 0) <
    MIN_REPLY_LANGUAGE_LETTERS_V1
    ? ({ kind: 'manual' } as const)
    : ({ kind: 'written' } as const)
}

/** A target choice never supplies evidence about the guest's language. */
export function recordedGuestLanguage(
  facts: Pick<LocalReplyFacts, 'originalStatus' | 'original' | 'reviewLanguage'>,
) {
  if (facts.originalStatus !== 'original_present') return null
  const mapped = mapReplyLanguageMetadata(facts.reviewLanguage)
  if (mapped.status !== 'supported' || !mapped.language) return null
  // An exact phrase can contradict a source language label, never supply
  // the label. With conflicting evidence wait for the manager's selection.
  const phrase = facts.original && matchShortPhrase(facts.original)
  if (phrase && phrase.sourceLanguage !== mapped.language.templateGroup) return null
  return mapped.language.tag
}
export type CheckedFallback = Readonly<{
  scenario: WrittenScenario
  topic: ScenarioTopic | null
  languageTag: string
  shorter?: number
}>
type Input = ReplyDeliveryOptions & { fallback?: CheckedFallback }
const index = z.int().min(0).max(255)
export const frameIndicesSchema = z.strictObject({
  contactSentence: index,
  closing: index,
  signOff: index,
  emoji: index,
})
const fields = frameIndicesSchema.keyof().options
type Indices = z.infer<typeof frameIndicesSchema>
const identifier = z.string().regex(/^[a-z0-9._-]{1,120}$/u)
export const localChoiceSchema = z.strictObject({
  version: z.literal(1),
  catalogue: z.enum([
    'rating-replies-v1',
    'short-reply-patterns-v1',
    'case-templates-v1',
  ]),
  wordingId: identifier,
  wordingRevision: z.int().positive(),
  phraseId: identifier.nullable(),
  target: localReplyTargetSchema,
  languageTag: replyTagSchema,
  scenario: z.enum(WRITTEN_SCENARIOS).nullable(),
  topic: z.enum(SCENARIO_TOPICS).nullable(),
  tone: replyToneSchema.nullable(),
  includeContact: z.boolean().nullable(),
  shorter: z.int().positive().nullable(),
  frameDigest: z.string().regex(/^[a-f0-9]{64}$/u),
  indices: frameIndicesSchema,
  brandVersion: z.int().nonnegative(),
})
export type LocalChoice = z.infer<typeof localChoiceSchema>
type Unavailable =
  | 'choose_language'
  | 'unavailable'
  | 'phrase_opening_unavailable'
  | 'phrase_style_unavailable'
const unavailable = (reason: Unavailable = 'unavailable') =>
  ({ status: 'unavailable', reason }) as const
function tagFor(
  facts: LocalReplyFacts,
  target: ReplyTarget,
  route: LocalReason,
  guest: string | null,
  checked?: CheckedFallback,
) {
  if (target.kind === 'explicit') return route === 'explicit_template' ? null : target.tag
  if (target.kind === 'property_default') {
    if (route === 'short_phrase' || !facts.propertyLanguage) return null
    return parseCanonicalReplyLanguageTag(facts.propertyLanguage)?.tag ?? null
  }
  return guest ?? (route === 'explicit_template' ? checked?.languageTag : null) ?? null
}

function routeFor(facts: LocalReplyFacts, input: Input) {
  const route = decideReplyRoute(facts)
  if (route.kind === 'manual') return null
  if (input.fallback) {
    if (route.kind !== 'written' || input.target.kind === 'explicit') return null
    return {
      route: 'explicit_template',
      kind: 'fallback',
      catalogue: 'case-templates-v1',
      phraseId: null,
      scenario: input.fallback.scenario,
      topic: input.fallback.topic,
      pool: LOCAL_REPLY_CATALOGUE.caseTemplates,
    } as const
  }
  if (route.kind === 'written') return null
  if (route.kind === 'rating')
    return {
      route: 'rating',
      kind: 'rating',
      catalogue: 'rating-replies-v1',
      phraseId: null,
      scenario: null,
      topic: null,
      pool: LOCAL_REPLY_CATALOGUE.ratingBodies,
    } as const
  return {
    route: 'short_phrase',
    kind: 'phrase',
    catalogue: 'short-reply-patterns-v1',
    phraseId: route.phrase.id,
    scenario: route.phrase.case,
    topic: null,
    pool: LOCAL_REPLY_CATALOGUE.phraseResponses,
  } as const
}

// Account and property generations bind an outstanding preview. Once saved,
// compare the actual resolved choices under their original contract instead.
// An unrelated edit elsewhere in the directory need not retire this reply.
function effectiveReplyFrame(
  facts: LocalReplyFacts,
  decision: Pick<
    Parameters<typeof buildScenarioFrame>[0],
    | 'languageTag'
    | 'topic'
    | 'tone'
    | 'scenario'
    | 'shorter'
    | 'includeContact'
    | 'openingCount'
  >,
) {
  return buildScenarioFrame({
    ...facts,
    ...decision,
    versions: { account: 0, property: 0 },
    ...(facts.original ? { guestWords: bodyWordCount(facts.original) } : {}),
  })
}

function optionSet(
  frame: EffectiveFrame,
  route: LocalReason,
  field: string,
  keys: string[],
): LibraryOptionSet {
  // Local acceptance, library publication and paid reservations have separate
  // lifetimes. None of the three ever rotates the other two.
  const setKey =
    'f' +
    sha256Hex(
      JSON.stringify(['local-choice-v1', frame.version, route, field, keys]),
    ).slice(1)
  return { setKey, keys }
}
function prepare(facts: LocalReplyFacts, input: Input) {
  const verified = routeFor(facts, input)
  if (
    !verified ||
    !localReplyTargetSchema.safeParse(input.target).success ||
    !facts.key.length
  )
    return unavailable()
  const guest = recordedGuestLanguage(facts)
  const { route, scenario, topic } = verified
  const languageTag = tagFor(facts, input.target, route, guest, input.fallback)
  if (!languageTag) return unavailable('choose_language')
  if (input.fallback && input.fallback.languageTag !== languageTag) return unavailable()
  const frame = effectiveReplyFrame(facts, {
    languageTag,
    scenario,
    topic,
    tone: input.tone,
    includeContact: input.includeContact,
    shorter: input.fallback?.shorter,
  })
  if (frame.status !== 'ready') return unavailable()
  const { resolved } = frame
  const render = {
    voice: facts.voice,
    propertyName: facts.propertyName,
    reviewerDisplayName: facts.reviewerDisplayName,
    resolved,
  }
  const request: LocalBodyInput = {
    route: verified.kind,
    scenario,
    style: resolved.style,
    languageTag,
    rating: facts.rating,
    ...(verified.kind === 'phrase' ? { phrase: facts.original! } : {}),
    ...(resolved.namePlacement === 'in_sentence'
      ? { firstName: inSentenceName(render) }
      : {}),
  }
  const first = chooseLocalBody(request)
  if (first.status !== 'ready') {
    if (
      route === 'short_phrase' &&
      (first.reason === 'phrase_opening_unavailable' ||
        first.reason === 'phrase_style_unavailable')
    )
      return unavailable(first.reason)
    return unavailable()
  }
  const keys = resolved.style.variety
    ? verified.pool.flatMap((entry) =>
        chooseLocalBody({ ...request, wordingId: entry.id }).status === 'ready'
          ? [entry.id]
          : [],
      )
    : [first.id]
  if (!keys.length || keys.length > 256) return unavailable()
  const bodySet = optionSet(frame, route, 'body', keys)
  const sets = fields.map((field) => {
    const count = frame.optionCounts[field]
    const options = Array.from({ length: count }, (_, i) => String(i))
    return { field, set: optionSet(frame, route, field, options) }
  })
  return {
    status: 'prepared',
    facts,
    input,
    verified,
    frame,
    render,
    request,
    bodySet,
    sets,
    guestLanguage: guest,
  } as const
}
type Prepared = Extract<ReturnType<typeof prepare>, { status: 'prepared' }>

function renderExact(p: Prepared, wordingId: string, indices: Indices) {
  const { facts, input, verified, frame, request, bodySet, sets, guestLanguage } = p
  if (!bodySet.keys.includes(wordingId)) return unavailable()
  const rotation: RotationChoice[] = [{ set: bodySet, option: wordingId }]
  for (const { field, set } of sets) {
    const option = String(indices[field])
    if (set.keys.length === 0 ? option !== '0' : !set.keys.includes(option))
      return unavailable()
    if (set.keys.length > 0) rotation.push({ set, option })
  }
  const rendered = renderScenarioReply({
    ...p.render,
    route: verified.kind,
    wordingId,
    phrase: request.phrase,
    choices: indices,
  })
  const entry = verified.pool.find((v) => v.id === wordingId)
  if (!entry || rendered.status !== 'ready' || rendered.wordingId !== wordingId)
    return unavailable()
  if (!renderedDetailReferences(facts, { frame, text: rendered.text }))
    return unavailable()
  const choice: LocalChoice = {
    version: 1,
    catalogue: verified.catalogue,
    wordingId,
    wordingRevision: entry.revision,
    phraseId: verified.phraseId,
    target: input.target,
    languageTag: rendered.languageTag,
    scenario: verified.scenario,
    topic: verified.topic,
    tone: input.tone ?? null,
    includeContact: input.includeContact ?? null,
    shorter: input.fallback?.shorter ?? null,
    frameDigest: frame.version,
    indices,
    brandVersion: facts.brandVersion,
  }
  if (!localChoiceSchema.safeParse(choice).success) return unavailable()
  return {
    status: 'ready',
    text: rendered.text,
    route: verified.route,
    scenario: frame.resolved.scope.scenario,
    guestLanguage,
    choice,
    frame,
    rotation,
  } as const
}

type ReadOrder = (set: LibraryOptionSet) => Promise<readonly string[]>
async function next(set: LibraryOptionSet, read: ReadOrder) {
  if (set.keys.length < 2) return set.keys[0] ?? '0'
  const recent = await read(set)
  return (
    set.keys.find((k) => !recent.includes(k)) ?? recent.find((k) => set.keys.includes(k))!
  )
}

type PinnedSigner = Readonly<{ signOff: number; signerDigest: string }>
export function keepsSigner(
  facts: LocalReplyFacts,
  result: CheckedLocalChoice,
  pinned: PinnedSigner,
) {
  return (
    result.choice.indices.signOff === pinned.signOff &&
    scenarioSignerDigest(facts, result.frame, pinned.signOff) === pinned.signerDigest
  )
}

export async function prepareLocalChoice(
  facts: LocalReplyFacts,
  input: Input,
  read: ReadOrder,
  pinned?: PinnedSigner,
) {
  if ((input.fallback?.shorter !== undefined) !== !!pinned) return unavailable()
  const ready = prepare(facts, input)
  if (ready.status !== 'prepared') return ready
  const chosen = await next(ready.bodySet, read)
  const indices: Indices = { closing: 0, contactSentence: 0, signOff: 0, emoji: 0 }
  for (const { field, set } of ready.sets) {
    indices[field] =
      field === 'signOff' && pinned ? pinned.signOff : Number(await next(set, read))
  }
  const result = renderExact(ready, chosen, indices)
  return pinned && result.status === 'ready' && !keepsSigner(facts, result, pinned)
    ? unavailable()
    : result
}
export type CheckedLocalChoice = Extract<
  ReturnType<typeof renderExact>,
  { status: 'ready' }
>

export function localLanguageChoices(
  facts: LocalReplyFacts,
  options: Omit<ReplyDeliveryOptions, 'target'> = {},
) {
  return BUILTIN_REPLY_VOICE_LANGUAGE_GROUPS.filter((tag) => {
    const p = prepare(facts, { ...options, target: { kind: 'explicit', tag } })
    return (
      p.status === 'prepared' &&
      renderExact(p, p.bodySet.keys[0]!, {
        closing: 0,
        contactSentence: 0,
        signOff: 0,
        emoji: 0,
      }).status === 'ready'
    )
  })
}

/** Accept, Undo and every subsequent transition re-render the precise choice.
 * No rotation read or new selection is permitted here. */
export function readLocalChoice(
  facts: LocalReplyFacts,
  route: LocalReason,
  stored: unknown,
): CheckedLocalChoice | null {
  const parsed = localChoiceSchema.safeParse(stored)
  if (!parsed.success) return null
  const c = parsed.data
  const verified = prepare(facts, {
    target: c.target,
    tone: c.tone ?? undefined,
    includeContact: c.includeContact ?? undefined,
    ...(route === 'explicit_template' && c.scenario
      ? {
          fallback: {
            scenario: c.scenario,
            languageTag: c.languageTag,
            topic: c.topic,
            shorter: c.shorter ?? undefined,
          },
        }
      : {}),
  })
  if (verified.status !== 'prepared' || verified.verified.route !== route) return null
  const checked = renderExact(verified, c.wordingId, c.indices)
  return checked.status === 'ready' && isDeepStrictEqual(checked.choice, c)
    ? checked
    : null
}
