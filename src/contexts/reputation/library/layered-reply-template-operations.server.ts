import { timingSafeEqual } from 'node:crypto'
import { unfilledReplySlots } from '../domain/review-rules'
import {
  templateOptions,
  legacyTemplateOptions,
  selectLegacyTemplate,
  selectTemplate,
  renderTemplate,
  templateSignature,
  templateSource,
  type TemplateSelection,
} from './template-options.server'
import type { ReplyRevision } from '#/shared/reply/reply-revision'
import type { ReplyTemplatePreviewDto, ReviewedLibraryChoice } from './contracts'
import type { StaffPublicApi } from '#/contexts/identity/public-api'
import type { AuthContext } from '#/shared/domain/auth-context'
import type { ReviewId } from '#/shared/domain/ids'
import {
  mapReviewLanguageMetadata,
  type EvaluatedReviewLanguage,
} from '#/shared/ai-review-language-catalogue'
import type { ConcreteReplyLanguageResult } from '#/shared/ai-reply-language-verifier'
import {
  parseCanonicalReplyLanguageTag,
  type ConcreteReplyLanguage,
} from '#/shared/reply-language-catalogue'
import { checkReplyText } from '#/shared/reply-library/reply-checks'
import {
  maxSimilarity,
  replySimilarityByPart,
  REPLY_DUPLICATE_SIMILARITY_THRESHOLD,
} from '#/shared/reply-library/reply-similarity'
import { BUILTIN_REPLY_VOICE, resolveVoice } from '#/shared/reply-library/reply-voice'
import type {
  LoadedReplyTemplateDto,
  ReplyDraftCheckDto,
  ReplyLibraryRef,
  ReplyTemplateLanguageTarget as ReplyTemplateLanguageTargetDto,
  ReplyTemplateListItemDto,
  ReplyTemplateListResultDto,
} from './contracts'
import type { ReplyLibraryRepository } from './reply-library-repository.port.server'
import type { ReviewRepository } from '../reviews/review-repository.port.server'
import type { Review } from '../domain/review-types'
import { reviewError } from '../domain/review-errors'
import type { DraftReply } from '../replies/reply-operations.server'
import {
  deliveryForProperty,
  requireAccessibleReview,
  requireReplyManager,
} from '../replies/reply-access.server'

type ReplyTemplateLanguageTarget = ReplyTemplateLanguageTargetDto
export type ResolveReplyTemplateLanguage = (
  input: Readonly<{ text: string; evaluatedLanguage: EvaluatedReviewLanguage }>,
) => Promise<ConcreteReplyLanguageResult>

export type ListReplyTemplates = (
  input: Readonly<{
    reviewId: ReviewId
    targetLanguage: ReplyTemplateLanguageTarget
    replyInputVersion?: string
  }>,
  ctx: AuthContext,
) => Promise<ReplyTemplateListResultDto>

export type LoadReplyTemplate = (
  input: Readonly<{
    reviewId: ReviewId
    replyInputVersion?: string
    ref: ReplyLibraryRef
    targetLanguage: ReplyTemplateLanguageTarget
    expectedReply?: ReplyRevision | null
    reviewed?: ReviewedLibraryChoice
    excludeWordingKeys?: readonly string[]
  }>,
  ctx: AuthContext,
) => Promise<LoadedReplyTemplateDto>

type Deps = Readonly<{
  clock: () => Date
  confirmationKey: Uint8Array
  repository: ReplyLibraryRepository
  reviewRepo: ReviewRepository
  staffPublicApi: StaffPublicApi
  libraryDelivery?: ReturnType<typeof import('./library-load.server').createLibraryLoad>
  draftReply: DraftReply
  resolveReplyLanguage: ResolveReplyTemplateLanguage
}>

async function targetLanguage(
  deps: Pick<Deps, 'resolveReplyLanguage'>,
  review: Review,
  propertyDefault: string | null,
  target: ReplyTemplateLanguageTarget,
): Promise<ConcreteReplyLanguage | null> {
  if (target.kind === 'review_language' && review.text?.trim()) {
    const evaluatedLanguage = mapReviewLanguageMetadata(review.languageCode)
    if (evaluatedLanguage.status === 'supported') {
      const resolved = await deps.resolveReplyLanguage({
        text: review.text,
        evaluatedLanguage: evaluatedLanguage.language,
      })
      if (resolved.status === 'resolved') return resolved.language
    }
  }
  if (propertyDefault === null) return null
  return parseCanonicalReplyLanguageTag(propertyDefault)
}

type LoadInput = Parameters<LoadReplyTemplate>[0]
type PreviewInput = Omit<LoadInput, 'reviewed'> & {
  expectedReply: ReplyRevision | null
  inputVersion: string
}
type Request = Parameters<ListReplyTemplates>[0]
const changed = () =>
  reviewError(
    'invalid_input',
    'The review or template changed. Preview the wording again.',
  )

async function accessibleReview(deps: Deps, ctx: AuthContext, request: Request) {
  requireReplyManager(ctx)
  return requireAccessibleReview(deps, ctx, request.reviewId)
}

function usesReviewedTemplates(deps: Deps, review: Review) {
  return (
    deps.repository.usesReviewedReplies?.(review.organizationId, review.propertyId) ===
    true
  )
}

async function legacyContext(deps: Deps, review: Review, request: Request) {
  if (request.replyInputVersion !== undefined) throw changed()
  const snapshot = await deps.repository.loadSnapshot(
    review.organizationId,
    review.propertyId,
  )
  if (!snapshot) throw reviewError('property_not_found', 'Property not found')
  const language = await targetLanguage(
    deps,
    review,
    snapshot.defaultReplyLanguage,
    request.targetLanguage,
  )
  return { snapshot, languageGroup: language?.templateGroup ?? null }
}

async function context(deps: Deps, ctx: AuthContext, request: Request, review: Review) {
  const delivery = deliveryForProperty(deps.libraryDelivery, review)
  if (!delivery || !request.replyInputVersion)
    return { unavailable: 'Refresh the review before choosing a template.' } as const
  const snapshot = await deps.repository.loadSnapshot(
    review.organizationId,
    review.propertyId,
    true,
  )
  if (!snapshot) throw reviewError('property_not_found', 'Property not found')
  const source = templateSource(review, snapshot, deps.clock())
  if ('reason' in source) return { unavailable: source.reason } as const
  const language = await targetLanguage(
    deps,
    { ...review, text: source.original },
    snapshot.defaultReplyLanguage,
    request.targetLanguage,
  )
  if (!language)
    return {
      unavailable: 'Choose a reply language to use templates.',
    } as const
  await delivery.check(
    {
      review,
      replyInputVersion: request.replyInputVersion,
      ...('expectedReply' in request
        ? { expectedReply: (request as LoadInput).expectedReply }
        : {}),
    },
    ctx,
  )
  const input = {
    review,
    snapshot,
    language,
    kind: source.kind,
    key: deps.confirmationKey,
  }
  const inputVersion = templateSignature(deps.confirmationKey, 'source', {
    replyInputVersion: request.replyInputVersion,
    actor: ctx.userId,
    organization: review.organizationId,
    property: review.propertyId,
    review: review.id,
    epoch: review.sourceEpoch,
    revision: review.sourceRevision,
    digest: review.aiSourceDigest,
    kind: source.kind,
    original: source.original,
    rating: review.rating,
    reviewer: review.reviewerName,
    target: request.targetLanguage,
    language: language.tag,
  })
  return { input, inputVersion, delivery } as const
}

export const listReplyTemplates =
  (deps: Deps): ListReplyTemplates =>
  async (request, ctx) => {
    const review = await accessibleReview(deps, ctx, request)
    const blank = { recommendedTemplateId: null, recommendedReason: null }
    if (!usesReviewedTemplates(deps, review)) {
      const { snapshot, languageGroup } = await legacyContext(deps, review, request)
      if (!languageGroup) return { ...blank, groups: [] }
      const templates = legacyTemplateOptions(snapshot, review, languageGroup).map(
        ({ ref: id, title }) => ({ id, title }),
      )
      const recommended = templates[0]
      if (!recommended) return { ...blank, groups: [] }
      return {
        groups: [{ languageGroup, templates }],
        recommendedTemplateId: recommended.id,
        recommendedReason: `${review.rating} ${review.rating === 1 ? 'star' : 'stars'} · least used`,
      }
    }
    const result = await context(deps, ctx, request, review)
    if ('unavailable' in result)
      return { ...blank, groups: [], unavailableReason: result.unavailable }
    const { input, inputVersion } = result
    const items = templateOptions(input).map(
      ({ template }): ReplyTemplateListItemDto => ({
        id: template.ref,
        title: template.title,
      }),
    )
    return {
      ...blank,
      inputVersion,
      groups: items.length
        ? [{ languageGroup: input.language.templateGroup, templates: items }]
        : [],
    }
  }

function proof(
  deps: Deps,
  request: LoadInput,
  inputVersion: string,
  selection: TemplateSelection,
  expires: number,
) {
  const signature = templateSignature(deps.confirmationKey, 'selection', {
    inputVersion,
    expectedReply: request.expectedReply ?? null,
    ref: request.ref,
    expires,
    excluded: request.excludeWordingKeys ?? [],
    target: request.targetLanguage,
    selection: { ...selection, voice: selection.voice ?? null },
  })
  return 'v1.' + expires + '.' + signature
}
function matchesConfirmation(
  deps: Deps,
  request: LoadInput,
  inputVersion: string,
  selection: TemplateSelection,
  now: Date,
) {
  const receipt = request.reviewed
  if (!receipt) return true // A preview has no receipt yet.
  const expires = Number(receipt.confirmation.split('.')[1])
  if (
    request.expectedReply === undefined ||
    receipt.inputVersion !== inputVersion ||
    receipt.wordingKey !== selection.wordingKey ||
    !Number.isSafeInteger(expires) ||
    expires <= now.getTime() ||
    expires > now.getTime() + 600_000
  )
    return false
  const expected = Buffer.from(proof(deps, request, inputVersion, selection, expires))
  const given = Buffer.from(receipt.confirmation)
  return expected.length === given.length && timingSafeEqual(expected, given)
}

async function prepare(
  deps: Deps,
  request: LoadInput,
  ctx: AuthContext,
  review: Review,
  displayed?: string,
) {
  const result = await context(deps, ctx, request, review)
  if ('unavailable' in result)
    throw reviewError(
      'invalid_input',
      result.unavailable ?? 'The template is unavailable.',
    )
  const { input, inputVersion } = result
  if (displayed !== undefined && displayed !== inputVersion) throw changed()
  const choice = templateOptions(input).find((item) => item.template.ref === request.ref)
  if (!choice) throw reviewError('invalid_input', 'Reply template is unavailable')
  const selection = await selectTemplate(
    input,
    choice,
    (set) =>
      deps.repository.findPublishedUsage({
        organizationId: review.organizationId,
        propertyId: review.propertyId,
        set,
      }),
    request.excludeWordingKeys ?? [],
    request.reviewed?.wordingKey,
  )
  const at = deps.clock()
  if (
    !review.contentExpiresAt ||
    review.contentExpiresAt <= at ||
    !matchesConfirmation(deps, request, inputVersion, selection, at)
  )
    throw changed()
  return {
    input,
    inputVersion,
    selection,
    delivery: result.delivery,
    expires: Math.min(at.getTime() + 600_000, review.contentExpiresAt.getTime()),
  }
}

export const previewReplyTemplate =
  (deps: Deps) =>
  async (request: PreviewInput, ctx: AuthContext): Promise<ReplyTemplatePreviewDto> => {
    const review = await accessibleReview(deps, ctx, request)
    if (!usesReviewedTemplates(deps, review)) throw changed()
    const { input, inputVersion, selection, expires } = await prepare(
      deps,
      request,
      ctx,
      review,
      request.inputVersion,
    )
    const confirmation = proof(deps, request, inputVersion, selection, expires)
    return {
      kind: 'preview_library',
      choiceId: templateSignature(deps.confirmationKey, 'acknowledgement', confirmation),
      templateRevision: selection.identity.revision,
      ref: request.ref,
      expectedReply: request.expectedReply,
      text: selection.text,
      languageTag: selection.languageTag,
      bodyOnly: input.kind === 'text',
      unfinished: unfilledReplySlots(selection.text),
      hasAlternativeWording: selection.hasAlternativeWording,
      reviewed: {
        inputVersion,
        wordingKey: selection.wordingKey,
        confirmation,
      },
    }
  }

async function checkDraft(
  deps: Deps,
  review: Review,
  text: string,
  languageGroup: string,
  privacyMode: boolean,
  emojiAllowed: boolean,
  body?: string,
): Promise<ReplyDraftCheckDto> {
  const findings = checkReplyText({
    text,
    kind: 'final_reply',
    rating: review.rating,
    reviewKind: review.text?.trim() ? 'text' : 'rating_only',
    languageGroup,
    privacyMode,
    emojiAllowed,
  })
  const recent = await deps.repository.findRecentLiveReplyTexts({
    organizationId: review.organizationId,
    propertyId: review.propertyId,
    excludeReviewId: review.id,
    limit: 20,
  })
  // A published comparison supplies public words only. Match an exact short
  // paragraph as well, without inferring which lines are a guest name or signer.
  const scores =
    body === undefined
      ? { text: maxSimilarity(text, recent), body: 0 }
      : replySimilarityByPart(
          { text, body },
          recent.flatMap((other) =>
            other.split(/\r?\n\s*\r?\n/u).map((part) => ({ text: other, body: part })),
          ),
        )
  const similarity = Math.max(scores.text, scores.body)
  return {
    ...findings,
    maxSimilarity: similarity,
    similar: similarity >= REPLY_DUPLICATE_SIMILARITY_THRESHOLD,
  }
}

async function loadLegacyTemplate(
  deps: Deps,
  request: LoadInput,
  ctx: AuthContext,
  review: Review,
): Promise<LoadedReplyTemplateDto> {
  if (request.reviewed) throw changed()
  const { snapshot, languageGroup } = await legacyContext(deps, review, request)
  if (!languageGroup) throw reviewError('invalid_input', 'Reply template is unavailable')
  const selection = await selectLegacyTemplate(
    deps.repository,
    review,
    snapshot,
    languageGroup,
    request.ref,
    request.excludeWordingKeys ?? [],
  )
  const { text, template, voice, hasAlternativeWording, privacyMode, emojiAllowed } =
    selection
  const draft = await deps.draftReply(
    {
      reviewId: review.id,
      text,
      expectedReply: request.expectedReply,
      replyLanguageTag: languageGroup,
      template,
      ...(voice ? { voice } : {}),
    },
    ctx,
  )
  const duplicateCheck = await checkDraft(
    deps,
    review,
    text,
    languageGroup,
    privacyMode,
    emojiAllowed,
  ).catch(() => null)
  return { ...draft, hasAlternativeWording, duplicateCheck }
}

export const loadReplyTemplate =
  (deps: Deps): LoadReplyTemplate =>
  async (request, ctx) => {
    const review = await accessibleReview(deps, ctx, request)
    if (!usesReviewedTemplates(deps, review))
      return loadLegacyTemplate(deps, request, ctx, review)
    const { reviewed, replyInputVersion, expectedReply } = request
    if (!reviewed || !replyInputVersion || expectedReply === undefined) throw changed()
    const { input, inputVersion, selection, expires, delivery } = await prepare(
      deps,
      request,
      ctx,
      review,
    )
    const commitment = proof(deps, request, inputVersion, selection, expires)
    const guard = deps.repository.templateLoadGuard({
      actor: {
        organizationId: review.organizationId,
        propertyId: review.propertyId,
        actorId: ctx.userId,
      },
      review,
      validate(snapshot, now) {
        if (
          now.getTime() >= expires ||
          snapshot.defaultReplyLanguage !== input.snapshot.defaultReplyLanguage
        )
          return false
        const source = templateSource(review, snapshot, now)
        if ('reason' in source || source.kind !== input.kind) return false
        const locked = { ...input, snapshot }
        const live = templateOptions(locked).find(
          (item) => item.template.ref === request.ref,
        )
        if (!live) return false
        const current = renderTemplate(
          locked,
          live,
          selection.wordingKey,
          selection.choices,
        )
        return (
          matchesConfirmation(deps, request, inputVersion, current, now) &&
          proof(deps, request, inputVersion, current, expires) === commitment
        )
      },
    })
    const { text, identity, wordingKey } = selection
    const loaded = await delivery.save(
      {
        review,
        guard,
        selection,
        target: request.targetLanguage,
        replyInputVersion,
        expectedReply,
        expiresAt: Number(reviewed.confirmation.split('.')[1]),
      },
      ctx,
    )
    const { draft } = loaded
    const voice = resolveVoice(
      BUILTIN_REPLY_VOICE,
      input.snapshot.accountVoice,
      input.snapshot.propertyVoice,
    )
    // This advisory read cannot turn a successful write into an apparent failure.
    const duplicateCheck = await checkDraft(
      deps,
      review,
      text,
      input.language.templateGroup,
      voice.privacyMode.value,
      voice.emojiMode.value === 'positive',
      selection.body,
    ).catch(() => null)
    return {
      ...draft,
      acknowledgement: {
        origin: 'library_load',
        // Match the reviewed expiry, not a new clock reading at load time.
        choiceId: templateSignature(
          deps.confirmationKey,
          'acknowledgement',
          reviewed.confirmation,
        ),
        successor: { id: draft.id, stateRevision: draft.stateRevision },
        ref: identity.ref,
        templateRevision: identity.revision,
        wordingKey,
        restorationReceipt: loaded.restorationReceipt,
        predecessor: loaded.predecessor,
        warnings: loaded.warnings,
        replyInputVersion: loaded.replyInputVersion,
      },
      hasAlternativeWording: selection.hasAlternativeWording,
      duplicateCheck,
    }
  }

export type CheckReplyDraft = ReturnType<typeof checkReplyDraft>
export const checkReplyDraft =
  (deps: Deps) =>
  async (
    input: Readonly<{ reviewId: ReviewId; text: string }>,
    ctx: AuthContext,
  ): Promise<ReplyDraftCheckDto> => {
    requireReplyManager(ctx)
    const review = await requireAccessibleReview(deps, ctx, input.reviewId)
    const snapshot = await deps.repository.loadSnapshot(
      review.organizationId,
      review.propertyId,
    )
    if (!snapshot) throw reviewError('property_not_found', 'Property not found')
    const voice = resolveVoice(
      BUILTIN_REPLY_VOICE,
      snapshot.accountVoice,
      snapshot.propertyVoice,
    )
    const language = await targetLanguage(deps, review, snapshot.defaultReplyLanguage, {
      kind: 'review_language',
    })
    return checkDraft(
      deps,
      review,
      input.text,
      language?.templateGroup ?? 'en-Latn',
      voice.privacyMode.value,
      voice.emojiMode.value === 'positive',
      usesReviewedTemplates(deps, review) ? input.text : undefined,
    )
  }
