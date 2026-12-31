import { describe, expect, it, vi } from 'vitest'
import '#/shared/auth/permissions'
import type { StaffPublicApi } from '#/contexts/identity/public-api'
import type { AuthContext } from '#/shared/domain/auth-context'
import { organizationId, propertyId, reviewId, userId } from '#/shared/domain/ids'
import { parseCanonicalReplyLanguageTag } from '#/shared/reply-language-catalogue'
import type { ReplyLibraryRepository } from './reply-library-repository.port.server'
import type { ReviewRepository } from '../reviews/review-repository.port.server'
import type { Reply, Review } from '../domain/review-types'
import {
  listReplyTemplates,
  previewReplyTemplate,
  loadReplyTemplate,
} from './layered-reply-template-operations.server'

const NOW = new Date('2026-10-30T12:00:00.000Z')
const ORGANIZATION = organizationId('90000000-0000-4000-8000-000000000001')
const PROPERTY = propertyId('90000000-0000-4000-8000-000000000002')
const REVIEW = reviewId('90000000-0000-4000-8000-000000000003')
const USER = userId('90000000-0000-4000-8000-000000000004')
const REPLY_INPUT_VERSION = '90000000-0000-4000-8000-000000000008'
const ARABIC_TEMPLATE_ID = '90000000-0000-4000-8000-000000000005'
const MANAGER: AuthContext = {
  organizationId: ORGANIZATION,
  userId: USER,
  role: 'PropertyManager',
}

function review(overrides: Partial<Review> = {}): Review {
  return {
    id: REVIEW,
    organizationId: ORGANIZATION,
    propertyId: PROPERTY,
    platform: 'google',
    externalId: 'external-review',
    externalLocationId: 'external-location',
    googleConnectionId: null,
    reviewerName: 'مريم',
    reviewerProfilePhotoUrl: null,
    googleReviewUrl: null,
    rating: 5,
    text: 'La estancia fue excelente y todo el personal fue muy amable y atento.',
    translatedText: null,
    languageCode: null,
    reviewedAt: NOW,
    sentimentLabel: null,
    sentimentScore: null,
    sourceCreatedAt: NOW,
    sourceUpdatedAt: NOW,
    firstFetchedAt: NOW,
    lastFetchedAt: NOW,
    contentExpiresAt: new Date(NOW.getTime() + 86_400_000),
    contentHash: null,
    sourceSeenGeneration: null,
    sourceEpoch: 1,
    sourceRevision: 1,
    analysisSequence: 1,
    aiSourceByteLength: 64,
    aiSourceDigest: '0'.repeat(64),
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  }
}

const LEGACY_RATING_REF = '90000000-0000-4000-8000-000000000010'

function dependencies(
  input: Readonly<{
    defaultReplyLanguage: string
    review?: Review
    withArabicTemplate?: boolean
    withLegacyRatingTemplate?: boolean
    reviewed?: boolean
    resolveLanguage?: 'es-Latn' | 'ar-Arab'
  }>,
) {
  const currentReview = input.review ?? review()
  const repository: ReplyLibraryRepository = {
    usesReviewedReplies: (org, property) =>
      input.reviewed === true && org === ORGANIZATION && property === PROPERTY,
    scenarioCommand: vi.fn(),
    templateLoadGuard: vi.fn(),
    loadSnapshot: vi.fn(async () => ({
      propertyName: 'Harbor House',
      sourceEpoch: 1,
      defaultReplyLanguage: input.defaultReplyLanguage,
      accountVoice: null,
      propertyVoice: null,
      accountTemplates: [],
      propertyTemplates: input.withLegacyRatingTemplate
        ? [
            {
              id: LEGACY_RATING_REF,
              organizationId: ORGANIZATION,
              propertyId: PROPERTY,
              builtinKey: null,
              basedOnTemplateId: null,
              basedOnBuiltinVersion: null,
              revisionId: '90000000-0000-4000-8000-000000000011',
              revision: 1,
              revisionCreatedAt: NOW,
              title: 'A personal thank-you',
              starsMin: 5,
              starsMax: 5,
              reviewKind: 'rating_only' as const,
              topic: null,
              wordings: [
                { key: '1', languageGroup: 'en-Latn', body: 'Thanks for your support.' },
                {
                  key: '2',
                  languageGroup: 'en-Latn',
                  body: 'Cheers for taking the time.',
                },
              ],
            },
          ]
        : input.withArabicTemplate
          ? [
              {
                id: ARABIC_TEMPLATE_ID,
                organizationId: ORGANIZATION,
                propertyId: PROPERTY,
                builtinKey: null,
                basedOnTemplateId: null,
                basedOnBuiltinVersion: null,
                revisionId: '90000000-0000-4000-8000-000000000006',
                revision: 1,
                revisionCreatedAt: NOW,
                title: 'Arabic welcome',
                starsMin: 4,
                starsMax: 5,
                reviewKind: 'text' as const,
                topic: null,
                wordings: [
                  {
                    key: '1',
                    languageGroup: 'ar-Arab',
                    body: 'شكرًا لكم على مشاركة تجربتكم الرائعة معنا.',
                  },
                ],
              },
            ]
          : [],
      visibility: [],
    })),
    loadAccountVoice: vi.fn(),
    saveVoice: vi.fn(),
    saveTemplate: vi.fn(),
    setHidden: vi.fn(),
    archiveCustomization: vi.fn(),
    loadVoiceOverridesForShare: vi.fn(),
    reserveAiFrame: vi.fn(),
    findPublishedUsage: vi.fn(async () => []),
    findLegacyPublishedUsage: vi.fn(async () => []),
    findRecentLiveReplyTexts: vi.fn(async () => []),
  }
  const reviewRepo = {
    findById: vi.fn(async () => currentReview),
  } as unknown as ReviewRepository
  const staffPublicApi = {
    getAccessiblePropertyIds: vi.fn(async () => [PROPERTY]),
    getAssignedPortals: vi.fn(async () => []),
  } as StaffPublicApi
  const draftReply = vi.fn(
    async (draft): Promise<Reply> =>
      ({
        id: '90000000-0000-4000-8000-000000000007',
        reviewId: REVIEW,
        organizationId: ORGANIZATION,
        text: draft.text,
      }) as unknown as Reply,
  )
  const resolveReplyLanguage = vi.fn(async () => ({
    status: 'resolved' as const,
    language: parseCanonicalReplyLanguageTag(input.resolveLanguage ?? 'es-Latn')!,
  }))
  const libraryDelivery = {
    appliesTo: ({
      organizationId,
      propertyId,
    }: {
      organizationId: string
      propertyId: string
    }) =>
      input.reviewed === true &&
      organizationId === ORGANIZATION &&
      propertyId === PROPERTY,
    check: vi.fn(async () => undefined),
    save: vi.fn(
      async ({ selection }: { selection: { text: string; languageTag: string } }) => ({
        draft: {
          id: '90000000-0000-4000-8000-000000000009',
          reviewId: REVIEW,
          stateRevision: 1,
          text: selection.text,
          replyLanguageTag: selection.languageTag,
        } as Reply,
        predecessor: 'absent' as const,
        restorationReceipt: null,
        replyInputVersion: REPLY_INPUT_VERSION,
        warnings: [],
      }),
    ),
  }
  return {
    libraryDelivery,
    repository,
    reviewRepo,
    staffPublicApi,
    draftReply,
    resolveReplyLanguage,
    clock: () => NOW,
    confirmationKey: Buffer.alloc(32, 3),
  }
}

describe('layered reply template language resolution', () => {
  it('lists Spanish built-ins for an explicit property-default target', async () => {
    const deps = dependencies({ defaultReplyLanguage: 'es-Latn' })

    const result = await listReplyTemplates(deps)(
      { reviewId: REVIEW, targetLanguage: { kind: 'property_default' } },
      MANAGER,
    )

    expect(result.groups).toHaveLength(1)
    expect(result.groups[0]?.languageGroup).toBe('es-Latn')
    expect(result.groups[0]?.templates[0]?.id).toMatch(/^builtin:/u)
    expect(deps.resolveReplyLanguage).not.toHaveBeenCalled()
  })

  it('detects a Spanish review for a review-language target', async () => {
    const deps = dependencies({
      defaultReplyLanguage: 'en-Latn',
      resolveLanguage: 'es-Latn',
    })

    const result = await listReplyTemplates(deps)(
      { reviewId: REVIEW, targetLanguage: { kind: 'review_language' } },
      MANAGER,
    )

    expect(result.groups[0]?.languageGroup).toBe('es-Latn')
    expect(deps.resolveReplyLanguage).toHaveBeenCalledWith(
      expect.objectContaining({ text: expect.stringContaining('estancia') }),
    )
  })

  it('lists a property-owned Arabic template without built-in Arabic wordings', async () => {
    const deps = dependencies({
      defaultReplyLanguage: 'ar-Arab',
      withArabicTemplate: true,
    })

    const result = await listReplyTemplates(deps)(
      { reviewId: REVIEW, targetLanguage: { kind: 'property_default' } },
      MANAGER,
    )

    expect(result.groups).toEqual([
      {
        languageGroup: 'ar-Arab',
        templates: [expect.objectContaining({ id: `template:${ARABIC_TEMPLATE_ID}` })],
      },
    ])
  })

  it('loads the same detected Arabic template unframed', async () => {
    const deps = dependencies({
      defaultReplyLanguage: 'en-Latn',
      withArabicTemplate: true,
      resolveLanguage: 'ar-Arab',
    })

    const result = await loadReplyTemplate(deps)(
      {
        reviewId: REVIEW,
        ref: `template:${ARABIC_TEMPLATE_ID}`,
        targetLanguage: { kind: 'review_language' },
      },
      MANAGER,
    )

    expect(deps.draftReply).toHaveBeenCalledWith(
      expect.objectContaining({
        text: 'شكرًا لكم على مشاركة تجربتكم الرائعة معنا.',
        replyLanguageTag: 'ar-Arab',
      }),
      MANAGER,
    )
    expect(result.hasAlternativeWording).toBe(false)
  })
})

const target = { kind: 'property_default' } as const
const listRequest = { reviewId: REVIEW, targetLanguage: target }
const reviewedRequest = { ...listRequest, replyInputVersion: REPLY_INPUT_VERSION }
async function previewRequest(deps: ReturnType<typeof dependencies>, ref?: string) {
  const result = await listReplyTemplates(deps)(reviewedRequest, MANAGER)
  const id = ref ?? result.groups[0]?.templates[0]?.id
  if (!result.inputVersion || !id) throw Error('Missing fixture template')
  return {
    ...reviewedRequest,
    ref: id,
    inputVersion: result.inputVersion,
    expectedReply: null,
  }
}

describe('the legacy template picker for an unlisted property', () => {
  it('recommends a written template and loads the framed draft in one call', async () => {
    const deps = dependencies({
      defaultReplyLanguage: 'en-Latn-US',
      review: review({ reviewerName: 'Alex Parker' }),
    })
    const library = await listReplyTemplates(deps)(listRequest, MANAGER)
    const recommended = library.groups[0]?.templates[0]?.id
    expect(recommended).toMatch(/^builtin:/u)
    expect(library).toMatchObject({
      recommendedTemplateId: recommended,
      recommendedReason: '5 stars · least used',
    })
    expect(library.inputVersion).toBeUndefined()

    const result = await loadReplyTemplate(deps)(
      { ...listRequest, ref: recommended!, expectedReply: null },
      MANAGER,
    )
    expect(result.text).toMatch(/^(?:Hi|Hello|Dear)\b/u)
    expect(result.text).toContain('Harbor House')
    expect(result.acknowledgement).toBeUndefined()
    expect(deps.draftReply).toHaveBeenCalledWith(
      expect.objectContaining({ text: result.text, replyLanguageTag: 'en-Latn' }),
      MANAGER,
    )
  })

  it('keeps saved rating-only wording available for manual selection and rotation', async () => {
    const deps = dependencies({
      defaultReplyLanguage: 'en-Latn',
      review: review({ rating: 5, text: null }),
      withLegacyRatingTemplate: true,
    })
    const ref = `template:${LEGACY_RATING_REF}` as const
    const result = await listReplyTemplates(deps)(listRequest, MANAGER)
    expect(result.groups[0]?.templates).toContainEqual({
      id: ref,
      title: 'A personal thank-you',
    })
    const saved = await loadReplyTemplate(deps)(
      { ...listRequest, ref, excludeWordingKeys: ['1'] },
      MANAGER,
    )
    expect(saved.text).toContain('Cheers for taking the time.')
    expect(saved.hasAlternativeWording).toBe(true)
  })

  it('refuses the reviewed preview contract before reading an unlisted property’s templates', async () => {
    const deps = dependencies({ defaultReplyLanguage: 'en-Latn' })
    await expect(
      previewReplyTemplate(deps)(
        {
          ...listRequest,
          ref: 'builtin:RO5',
          expectedReply: null,
          inputVersion: 'f'.repeat(64),
        },
        MANAGER,
      ),
    ).rejects.toMatchObject({ code: 'invalid_input' })
    await expect(
      loadReplyTemplate(deps)(
        {
          ...reviewedRequest,
          ref: 'builtin:RO5',
          reviewed: {
            wordingKey: '1',
            inputVersion: 'f'.repeat(64),
            confirmation: 'fake',
          },
        },
        MANAGER,
      ),
    ).rejects.toMatchObject({ code: 'invalid_input' })
    expect(deps.repository.loadSnapshot).not.toHaveBeenCalled()
    expect(deps.draftReply).not.toHaveBeenCalled()
  })
})

describe('reviewing the exact library wording', () => {
  it('offers no suggestion for five stars and a disputed transaction, previews the body and saves it once', async () => {
    const deps = dependencies({
      reviewed: true,
      defaultReplyLanguage: 'en-Latn-US',
      review: review({ text: 'I was charged twice for parking.' }),
    })
    const result = await listReplyTemplates(deps)(reviewedRequest, MANAGER)
    expect(result).toMatchObject({ recommendedReason: null, recommendedTemplateId: null })
    const request = await previewRequest(deps)
    const preview = await previewReplyTemplate(deps)(request, MANAGER)
    expect(preview).toMatchObject({
      kind: 'preview_library',
      languageTag: 'en-Latn-US',
      ref: request.ref,
      bodyOnly: true,
    })
    expect(preview.text).not.toMatch(
      /^(Hi|Hello|Dear)|Harbor House|Regards|\{visit_word\}/u,
    )
    expect(deps.draftReply).not.toHaveBeenCalled()
    expect(deps.repository.findRecentLiveReplyTexts).not.toHaveBeenCalled()
    await loadReplyTemplate(deps)({ ...request, reviewed: preview.reviewed }, MANAGER)
    expect(deps.libraryDelivery.save).toHaveBeenCalledTimes(1)
    expect(deps.draftReply).not.toHaveBeenCalled()
    expect(deps.libraryDelivery.save).toHaveBeenCalledWith(
      expect.objectContaining({
        selection: expect.objectContaining({
          text: preview.text,
          languageTag: preview.languageTag,
        }),
      }),
      MANAGER,
    )
    expect(deps.libraryDelivery.save.mock.calls[0]?.[0].selection).not.toHaveProperty(
      'voice.digest',
    )
  })
  it('shows safe fully framed rating wording and requires its signed confirmation to load', async () => {
    const deps = dependencies({
      reviewed: true,
      defaultReplyLanguage: 'en-Latn',
      review: review({ rating: 3, text: null }),
    })
    vi.mocked(deps.repository.findPublishedUsage).mockResolvedValue(['2'])
    const request = await previewRequest(deps, 'builtin:RO3')
    const preview = await previewReplyTemplate(deps)(request, MANAGER)
    expect(preview.bodyOnly).toBe(false)
    expect(preview.text).toContain('Thank you for your rating.')
    expect(preview.text).toContain('Harbor House')
    expect(preview.text).not.toMatch(/visit|again|return|investigat/iu)
    expect(deps.draftReply).not.toHaveBeenCalled()
    expect(
      (await loadReplyTemplate(deps)({ ...request, reviewed: preview.reviewed }, MANAGER))
        .text,
    ).toBe(preview.text)
    await expect(loadReplyTemplate(deps)(request, MANAGER)).rejects.toMatchObject({
      code: 'invalid_input',
    })
    await expect(
      loadReplyTemplate(deps)(
        {
          ...request,
          reviewed: preview.reviewed,
          ref: request.ref,
          excludeWordingKeys: ['1', '2', '3', '4', '5'],
        },
        MANAGER,
      ),
    ).rejects.toMatchObject({ code: 'invalid_input' })
    expect(deps.libraryDelivery.save).toHaveBeenCalledTimes(1)
    expect(deps.draftReply).not.toHaveBeenCalled()
  })
  it.each([
    { text: null, translatedText: 'Great!' },
    { text: '(Translated by Google) My card was charged twice' },
    { text: null, contentExpiresAt: NOW },
    { text: null, contentExpiresAt: null },
    { text: null, sourceEpoch: 2 },
  ])(
    'refuses a translated-only, absent or stale source across each entrance',
    async (fields) => {
      const deps = dependencies({
        reviewed: true,
        defaultReplyLanguage: 'en-Latn',
        review: review(fields),
      })
      expect((await listReplyTemplates(deps)(reviewedRequest, MANAGER)).groups).toEqual(
        [],
      )
      const input = { ...reviewedRequest, ref: 'builtin:RO5' }
      await expect(
        previewReplyTemplate(deps)(
          { ...input, inputVersion: 'f'.repeat(64), expectedReply: null },
          MANAGER,
        ),
      ).rejects.toMatchObject({ code: 'invalid_input' })
      await expect(loadReplyTemplate(deps)(input, MANAGER)).rejects.toMatchObject({
        code: 'invalid_input',
      })
      expect(deps.draftReply).not.toHaveBeenCalled()
      expect(deps.resolveReplyLanguage).not.toHaveBeenCalled()
    },
  )
  it('rejects substitutions of target, actor, base, exclusions, source, confirmation or time without writing', async () => {
    const deps = dependencies({
      reviewed: true,
      defaultReplyLanguage: 'en-Latn',
      review: review({ text: null }),
    })
    const request = await previewRequest(deps)
    const { reviewed } = await previewReplyTemplate(deps)(request, MANAGER)
    const input = { ...request, reviewed }
    const refused = { code: 'invalid_input' }
    for (const change of [
      { expectedReply: { id: crypto.randomUUID(), stateRevision: 1 } },
      { targetLanguage: { kind: 'review_language' as const } },
      { excludeWordingKeys: ['unknown'] },
      { reviewed: { ...reviewed, confirmation: reviewed.confirmation + 'f' } },
      { reviewed: { ...reviewed, inputVersion: 'f'.repeat(64) } },
    ])
      await expect(
        loadReplyTemplate(deps)({ ...input, ...change }, MANAGER),
      ).rejects.toMatchObject(refused)
    await expect(
      loadReplyTemplate(deps)(input, { ...MANAGER, userId: userId('someone-else') }),
    ).rejects.toMatchObject(refused)
    await expect(
      loadReplyTemplate({ ...deps, clock: () => new Date(NOW.getTime() + 601_000) })(
        input,
        MANAGER,
      ),
    ).rejects.toMatchObject(refused)
    vi.mocked(deps.reviewRepo.findById).mockResolvedValue(
      review({ text: null, sourceRevision: 2 }),
    )
    await expect(loadReplyTemplate(deps)(input, MANAGER)).rejects.toMatchObject(refused)
    expect(deps.libraryDelivery.save).not.toHaveBeenCalled()
    expect(deps.draftReply).not.toHaveBeenCalled()
  })
  it('keeps a successful load when the optional duplicate lookup fails', async () => {
    const deps = dependencies({ defaultReplyLanguage: 'en-Latn', reviewed: true })
    const request = await previewRequest(deps)
    vi.mocked(deps.repository.findRecentLiveReplyTexts).mockRejectedValue(
      new Error('comparison unavailable'),
    )
    const { reviewed } = await previewReplyTemplate(deps)(request, MANAGER)
    const saved = await loadReplyTemplate(deps)({ ...request, reviewed }, MANAGER)
    expect(saved.duplicateCheck).toBeNull()
    expect(deps.libraryDelivery.save).toHaveBeenCalledTimes(1)
    expect(deps.draftReply).not.toHaveBeenCalled()
  })
})
