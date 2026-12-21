import { createHmac } from 'node:crypto'
import { canonicalizeRfc8785 } from '#/shared/json/canonical-json'
import { parseGoogleReviewComment } from '#/shared/google-contracts/google-review-comment'
import type {
  ConcreteReplyLanguage,
  ReplyTemplateLanguageGroup,
} from '#/shared/reply-language-catalogue'
import { replyCommentProblem } from '#/shared/google-provider-control/reply-comment'
import { BUILTIN_REPLY_LIBRARY_VERSION } from '#/shared/reply-library/builtin-library'
import { EMPTY_SCENARIO_STATE } from '#/shared/reply-library/scenario-settings'
import {
  BUILTIN_REPLY_VOICE,
  resolveVoice,
  replyBand,
} from '#/shared/reply-library/reply-voice'
import {
  expandReplyBody,
  renderReply,
  isReplyRenderError,
  type ReplyRotationChoices,
} from '#/shared/reply-library/render-reply'
import { checkRatingTemplate } from '#/shared/reply-library/rating-template'
import { checkReplyText } from '#/shared/reply-library/reply-checks'
import { renderScenarioReply } from '#/shared/reply-library/scenario-reply'
import { isBuiltinReplyVoiceLanguageGroup } from '#/shared/reply-library/reply-voice-language-groups'
import {
  orderLibraryOptions,
  orderOptions,
  pickLeastRecentlyUsed,
} from '#/shared/reply-library/reply-rotation'
import {
  frameOptions,
  wordingOptions,
  type LibraryIdentity,
  type LibraryOptionSet,
} from './library-rotation.server'
import { resolveSnapshotTemplates } from './reply-library-resolver.contracts'
import { templateFrameChoices } from './template-frame-choices.server'
import { buildScenarioFrame } from './scenario-frame.server'
import type { ReplyLibraryTemplateDto } from './contracts'
import type {
  ReplyLibraryRepository,
  ReplyLibrarySnapshot,
} from './reply-library-repository.port.server'
import type { Review } from '../domain/review-types'
import { reviewError } from '../domain/review-errors'

type SourceReview = Pick<
  Review,
  'contentExpiresAt' | 'sourceEpoch' | 'text' | 'translatedText' | 'rating'
>
type TemplateReview = Pick<
  Review,
  'id' | 'organizationId' | 'propertyId' | 'rating' | 'reviewerName'
>

export function templateSource(
  review: SourceReview,
  snapshot: ReplyLibrarySnapshot,
  now: Date,
) {
  if (
    !review.contentExpiresAt ||
    !(review.contentExpiresAt > now) ||
    snapshot.sourceEpoch !== review.sourceEpoch ||
    review.text === undefined ||
    review.translatedText === undefined ||
    !Number.isInteger(review.rating) ||
    review.rating < 1 ||
    review.rating > 5
  )
    return { reason: 'Refresh the review before choosing a template.' } as const
  const parsed = parseGoogleReviewComment(review.text)
  // An unsplit legacy envelope mixes two languages, as in aiReviewOriginalStatus.
  if (
    (parsed.original && parsed.original !== review.text?.trim()) ||
    (!parsed.original && (parsed.translation || review.translatedText?.trim()))
  )
    return {
      reason: 'The original review is unavailable. You can still write your reply.',
    } as const
  return {
    original: parsed.original,
    kind: parsed.original ? 'text' : 'rating_only',
  } as const
}

/** A reset can expose an identically worded revision one from another layer. */
function identityOf(
  snapshot: ReplyLibrarySnapshot,
  template: ReplyLibraryTemplateDto,
  review: Pick<Review, 'organizationId' | 'propertyId'>,
): LibraryIdentity | null {
  const { layer, ref, revision } = template
  if (layer === 'builtin')
    return { ref, revision, layer, catalogue: BUILTIN_REPLY_LIBRARY_VERSION }
  const entries =
    layer === 'property' ? snapshot.propertyTemplates : snapshot.accountTemplates
  const matches = entries.filter(
    (item) =>
      item.organizationId === review.organizationId &&
      item.propertyId === (layer === 'property' ? review.propertyId : null) &&
      (item.builtinKey
        ? `builtin:${item.builtinKey}`
        : `template:${item.basedOnTemplateId ?? item.id}`) === ref,
  )
  const match = matches[0]
  if (!match || matches.length !== 1 || match.revision !== revision) return null
  return { ref, layer, revision, templateId: match.id, revisionId: match.revisionId }
}

type Versions = Readonly<{ account: number; property: number }>
type Input = {
  review: TemplateReview
  snapshot: ReplyLibrarySnapshot
  language: ConcreteReplyLanguage
  kind: 'rating_only' | 'text'
  key: Uint8Array
  /** A saved rating choice recomputes its frame digest under its own versions. */
  frameVersions?: Versions
}

type ReadyFrame = Extract<ReturnType<typeof buildScenarioFrame>, { status: 'ready' }>
type Wording = Readonly<{ key: string; body: string }>
type TemplateChoice = {
  template: ReplyLibraryTemplateDto
  identity: LibraryIdentity
  wordingSet: LibraryOptionSet
  wordings: readonly Wording[]
  frame: ReadyFrame | null
}

function versions(snapshot: ReplyLibrarySnapshot): Versions {
  return {
    account: snapshot.accountVoice?.version ?? 0,
    property: snapshot.propertyVoice?.version ?? 0,
  }
}

function compareTemplates(a: ReplyLibraryTemplateDto, b: ReplyLibraryTemplateDto) {
  return (
    Number(a.topic !== null) - Number(b.topic !== null) || a.title.localeCompare(b.title)
  )
}

/** A deliberate written choice has no inferred case or outer parts. */
export function templateOptions(input: Input): TemplateChoice[] {
  const { snapshot, review, language, kind, key, frameVersions } = input
  const voice = resolveVoice(
    BUILTIN_REPLY_VOICE,
    snapshot.accountVoice,
    snapshot.propertyVoice,
  )
  const frame =
    kind === 'text'
      ? null
      : buildScenarioFrame({
          state: snapshot.scenarioState ?? EMPTY_SCENARIO_STATE,
          voice,
          scenario: null,
          rating: review.rating,
          propertyId: review.propertyId,
          organizationId: review.organizationId,
          propertyName: snapshot.propertyName,
          languageTag: language.tag,
          versions: frameVersions ?? versions(snapshot),
          key,
        })
  if (frame?.status === 'invalid') return []
  const group = language.templateGroup
  return resolveSnapshotTemplates(snapshot)
    .flatMap((template) => {
      if (
        template.status === 'hidden' ||
        template.starsMin > review.rating ||
        template.starsMax < review.rating ||
        template.reviewKind !== kind
      )
        return []
      const identity = identityOf(snapshot, template, review)
      if (!identity) return []
      const available = template.wordings[group] ?? []
      if (new Set(available.map((w) => w.key)).size !== available.length) return []
      const wordings = available.filter(({ body }) => {
        const privacyMode = voice.privacyMode.value
        if (kind === 'rating_only')
          return checkRatingTemplate({
            body,
            languageGroup: group,
            privacyMode,
            starsMin: review.rating,
            starsMax: review.rating,
          })
        const text = expandReplyBody({ voice, languageGroup: group, body })
        return (
          replyCommentProblem(text) === null &&
          !checkReplyText({
            text,
            kind: 'template_body',
            reviewKind: kind,
            rating: review.rating,
            languageGroup: group,
            privacyMode,
            emojiAllowed: false,
          }).blocks.length
        )
      })
      if (!wordings.length) return []
      const keys = Object.values(template.wordings).flatMap((values) =>
        values.map((w) => w.key),
      )
      return [
        {
          template,
          identity,
          frame,
          wordingSet: wordingOptions(identity, keys),
          wordings,
        },
      ]
    })
    .sort((a, b) => compareTemplates(a.template, b.template))
}

export type ReadOrder = (set: LibraryOptionSet) => Promise<readonly string[]>

async function pickFrame(
  input: Input,
  frame: ReadyFrame,
  read: ReadOrder,
): Promise<Required<ReplyRotationChoices>> {
  const pick = async (field: 'closing' | 'signOff' | 'contactSentence' | 'emoji') => {
    const count = frame.optionCounts[field]
    if (count < 2) return 0
    const set = frameOptions(
      versions(input.snapshot),
      frame.resolved.scope.scenario,
      frame.resolved.languageGroup,
      field,
      count,
    )
    return Number(
      orderLibraryOptions(set.keys, await read(set), input.review.id + ':' + field)[0] ??
        0,
    )
  }
  const [closing, signOff, contactSentence, emoji] = await Promise.all([
    pick('closing'),
    pick('signOff'),
    pick('contactSentence'),
    pick('emoji'),
  ])
  return {
    closing,
    signOff,
    contactSentence,
    emoji,
    includeContact: frame.resolved.contact !== null,
  }
}

export async function selectTemplate(
  input: Input,
  choice: TemplateChoice,
  read: ReadOrder,
  excluded: readonly string[],
  pinned?: string,
) {
  const keys = choice.wordings.map((w) => w.key)
  const order =
    pinned === undefined && keys.length > 1 ? await read(choice.wordingSet) : []
  const selected =
    pinned ??
    orderLibraryOptions(
      keys,
      order,
      input.review.id + ':' + choice.template.ref,
      excluded,
    )[0]
  const wording = choice.wordings.find(
    (w) => w.key === selected && !excluded.includes(w.key),
  )
  if (!wording)
    throw reviewError('invalid_input', 'No other template wording is available')
  const choices = choice.frame ? await pickFrame(input, choice.frame, read) : null
  return renderTemplate(input, choice, wording.key, choices)
}

export function renderTemplate(
  input: Input,
  choice: TemplateChoice,
  wordingKey: string,
  choices: Required<ReplyRotationChoices> | null,
) {
  const { snapshot, review, language } = input
  const wording = choice.wordings.find((w) => w.key === wordingKey)
  if (!wording)
    throw reviewError('invalid_input', 'The template changed. Preview it again.')
  const voice = resolveVoice(
    BUILTIN_REPLY_VOICE,
    snapshot.accountVoice,
    snapshot.propertyVoice,
  )
  const { frame, identity } = choice
  const common = {
    identity,
    wordingKey,
    languageTag: language.tag,
    choices,
    hasAlternativeWording: choice.wordings.length > 1,
    versions: versions(snapshot),
    title: choice.template.title,
  }
  if (!frame) {
    const text = expandReplyBody({
      voice,
      languageGroup: language.templateGroup,
      body: wording.body,
    })
    return { ...common, text, body: text, voice: undefined }
  }
  if (!choices)
    throw reviewError('invalid_input', 'The rating template needs a new preview.')
  const result = renderScenarioReply({
    voice,
    resolved: frame.resolved,
    route: 'library',
    body: wording.body,
    propertyName: snapshot.propertyName,
    reviewerDisplayName: review.reviewerName,
    choices,
  })
  if (result.status !== 'ready') throw reviewError('invalid_input', result.reason)
  return {
    ...common,
    text: result.text,
    body: result.body,
    voice: {
      digest: frame.version,
      choices: templateFrameChoices(choices, replyBand(review.rating, false)),
    },
  }
}

export type TemplateSelection = ReturnType<typeof renderTemplate>
export function templateSignature(key: Uint8Array, purpose: string, value: unknown) {
  return createHmac('sha256', key)
    .update('repkey/library/' + purpose + '/v1\0')
    .update(canonicalizeRfc8785(value))
    .digest('hex')
}

export function legacyTemplateOptions(
  snapshot: ReplyLibrarySnapshot,
  review: Pick<Review, 'text' | 'rating'>,
  languageGroup: ReplyTemplateLanguageGroup,
) {
  const reviewKind = review.text?.trim() ? 'text' : 'rating_only'
  return resolveSnapshotTemplates(snapshot)
    .filter(
      (template) =>
        template.status !== 'hidden' &&
        template.starsMin <= review.rating &&
        template.starsMax >= review.rating &&
        template.reviewKind === reviewKind &&
        template.wordings[languageGroup]?.length,
    )
    .sort(compareTemplates)
}

export async function selectLegacyTemplate(
  repository: ReplyLibraryRepository,
  review: Review,
  snapshot: ReplyLibrarySnapshot,
  languageGroup: ReplyTemplateLanguageGroup,
  ref: ReplyLibraryTemplateDto['ref'],
  excludeWordingKeys: readonly string[],
) {
  const template = legacyTemplateOptions(snapshot, review, languageGroup).find(
    (option) => option.ref === ref,
  )
  if (!template) throw reviewError('invalid_input', 'Reply template is unavailable')
  const voice = resolveVoice(
    BUILTIN_REPLY_VOICE,
    snapshot.accountVoice,
    snapshot.propertyVoice,
  )
  const candidates = template.wordings[languageGroup] ?? []
  const allowed = candidates.filter(({ key }) => !excludeWordingKeys.includes(key))
  if (allowed.length === 0) {
    throw reviewError('invalid_input', 'No other template wording is available')
  }
  const usage =
    (await repository.findLegacyPublishedUsage?.({
      organizationId: review.organizationId,
      propertyId: review.propertyId,
      templateRef: template.ref,
    })) ?? []
  const wording = pickLeastRecentlyUsed<(typeof allowed)[number]>(
    allowed,
    usage.flatMap(({ wordingKey, publishedAt }) =>
      wordingKey === null
        ? []
        : [{ key: wordingKey, usedAtEpochMillis: publishedAt.getTime() }],
    ),
    `${review.id}:${template.ref}`,
  )!
  const voiceLanguageGroup = isBuiltinReplyVoiceLanguageGroup(languageGroup)
    ? languageGroup
    : null
  let rendered: ReturnType<typeof renderReply> | null = null
  if (voiceLanguageGroup !== null) {
    const recentVoice =
      (await repository.findLegacyPublishedUsage?.({
        organizationId: review.organizationId,
        propertyId: review.propertyId,
      })) ?? []
    const band = replyBand(review.rating, Boolean(review.text?.trim()))
    const locale = voice.localized[voiceLanguageGroup]
    const choiceUsage = (field: 'closing' | 'signOff' | 'contactSentence' | 'emoji') =>
      recentVoice.flatMap(({ voiceChoices, publishedAt }) =>
        voiceChoices === null
          ? []
          : [
              {
                key: String(voiceChoices[field]),
                usedAtEpochMillis: publishedAt.getTime(),
              },
            ],
      )
    const choices = {
      closing:
        orderOptions(
          locale.closings[band].value.length,
          choiceUsage('closing'),
          `${review.id}:closing`,
        )[0] ?? 0,
      signOff:
        orderOptions(
          locale.signOffWords[review.rating >= 4 ? 'positive' : 'negative'].value.length,
          choiceUsage('signOff'),
          `${review.id}:sign-off`,
        )[0] ?? 0,
      contactSentence:
        orderOptions(
          locale.contactSentences.value.length,
          choiceUsage('contactSentence'),
          `${review.id}:contact`,
        )[0] ?? 0,
      emoji:
        orderOptions(
          voice.emojiSet.value.length,
          choiceUsage('emoji'),
          `${review.id}:emoji`,
        )[0] ?? 0,
      includeContact: true,
    }
    rendered = renderTemplateReply({
      body: wording.body,
      voice,
      languageGroup: voiceLanguageGroup,
      rating: review.rating,
      hasText: Boolean(review.text?.trim()),
      reviewerDisplayName: review.reviewerName,
      propertyDisplayName: snapshot.propertyName,
      choices,
    })
  }
  const replyText = rendered?.text ?? wording.body
  const band = replyBand(review.rating, Boolean(review.text?.trim()))
  return {
    text: replyText,
    template: {
      layer: template.layer,
      ref: template.ref,
      revision: template.revision,
      wordingKey: wording.key,
    },
    ...(rendered
      ? {
          voice: {
            digest: rendered.voiceDigest,
            choices: templateFrameChoices(rendered.choices, band),
          },
        }
      : {}),
    hasAlternativeWording: candidates.length > 1,
    privacyMode: voice.privacyMode.value,
    emojiAllowed: voice.emojiMode.value === 'positive',
  }
}

/** A reply the voice cannot fit within Google's limit is the manager's to shorten, not a 500. */
function renderTemplateReply(
  input: Parameters<typeof renderReply>[0],
): ReturnType<typeof renderReply> {
  try {
    return renderReply(input)
  } catch (error) {
    if (isReplyRenderError(error)) {
      throw reviewError(
        'invalid_input',
        'This template is too long once the greeting and signature are added. Shorten it.',
      )
    }
    throw error
  }
}
