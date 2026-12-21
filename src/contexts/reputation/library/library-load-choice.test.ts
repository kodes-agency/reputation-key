import { describe, expect, it } from 'vitest'
import { organizationId, propertyId, reviewId } from '#/shared/domain/ids'
import {
  mapReplyLanguageMetadata,
  parseCanonicalReplyLanguageTag,
} from '#/shared/reply-language-catalogue'
import { BUILTIN_REPLY_VOICE, resolveVoice } from '#/shared/reply-library/reply-voice'
import { EMPTY_SCENARIO_STATE } from '#/shared/reply-library/scenario-settings'
import type { DeliveryFacts } from '../replies/reply-delivery-snapshot.server'
import type { Review } from '../domain/review-types'
import { advanceLibraryRotation, frameOptions } from './library-rotation.server'
import type { ReplyTemplateLanguageTarget } from './contracts'
import type {
  ReplyLibrarySnapshot,
  StoredReplyTemplate,
  StoredReplyVoice,
} from './reply-library-repository.port.server'
import {
  libraryLoadChoiceSchema,
  makeLibraryLoadChoice,
  readLibraryLoadChoice,
  type LibraryLoadChoice,
} from './library-load-choice.server'
import {
  renderTemplate,
  templateOptions,
  templateSource,
  type TemplateSelection,
} from './template-options.server'

const ORG = organizationId('91000000-0000-4000-8000-000000000001')
const PROPERTY = propertyId('91000000-0000-4000-8000-000000000002')
const REVIEW = reviewId('91000000-0000-4000-8000-000000000003')
const INPUT = '91000000-0000-4000-8000-000000000004'
const OTHER_INPUT = '91000000-0000-4000-8000-000000000005'
const TEMPLATE = '91000000-0000-4000-8000-000000000006'
const REVISION = '91000000-0000-4000-8000-000000000007'
const BASE = '91000000-0000-4000-8000-000000000008'
const BASE_REVISION = '91000000-0000-4000-8000-000000000009'
const KEY = Buffer.alloc(32, 5)
const WRITTEN = 'The stay was lovely and the staff were kind and attentive.'
const PROPERTY_DEFAULT = { kind: 'property_default' } as const
const REVIEW_LANGUAGE = { kind: 'review_language' } as const

function facts(overrides: Partial<DeliveryFacts> = {}): DeliveryFacts {
  return {
    organizationId: ORG,
    propertyId: PROPERTY,
    reviewId: REVIEW,
    propertyName: 'Pier Hotel',
    brandVersion: 4,
    key: KEY,
    state: EMPTY_SCENARIO_STATE,
    voice: resolveVoice(BUILTIN_REPLY_VOICE, null, null),
    versions: { account: 0, property: 0 },
    reviewerDisplayName: 'Emma',
    rating: 5,
    original: WRITTEN,
    originalStatus: 'original_present',
    reviewLanguage: null,
    propertyLanguage: 'en-Latn',
    replyInputVersion: INPUT,
    sourceEpoch: 1,
    sourceRevision: 1,
    replyStateRevision: 1,
    reviewedAtEpochMillis: Date.parse('2026-12-01T00:00:00.000Z'),
    contentExpiresAt: new Date('2027-01-01T00:00:00.000Z'),
    googleConnectionId: null,
    propertyVersion: 1,
    analysisSequence: 1,
    sourceDigest: '0'.repeat(64),
    sourceByteLength: 64,
    ...overrides,
  }
}
const rating = (stars: number, overrides: Partial<DeliveryFacts> = {}) =>
  facts({ rating: stars, original: null, originalStatus: 'no_comment', ...overrides })

function snapshot(overrides: Partial<ReplyLibrarySnapshot> = {}): ReplyLibrarySnapshot {
  return {
    propertyName: 'Pier Hotel',
    sourceEpoch: 1,
    defaultReplyLanguage: 'en-Latn',
    accountVoice: null,
    propertyVoice: null,
    accountTemplates: [],
    propertyTemplates: [],
    visibility: [],
    ...overrides,
  }
}

function custom(overrides: Partial<StoredReplyTemplate> = {}): StoredReplyTemplate {
  return {
    id: TEMPLATE,
    organizationId: ORG,
    propertyId: PROPERTY,
    builtinKey: null,
    basedOnTemplateId: null,
    basedOnBuiltinVersion: null,
    revisionId: REVISION,
    revision: 1,
    revisionCreatedAt: new Date('2026-12-01T00:00:00.000Z'),
    title: 'One star thanks',
    starsMin: 1,
    starsMax: 1,
    reviewKind: 'rating_only',
    topic: null,
    wordings: [
      { key: 'a', languageGroup: 'en-Latn', body: 'Thank you for your rating.' },
      {
        key: 'b',
        languageGroup: 'en-Latn',
        body: 'Thank you for taking a moment to rate us.',
      },
    ],
    ...overrides,
  }
}

function accountVoice(
  version: number,
  overrides: Partial<StoredReplyVoice> = {},
): StoredReplyVoice {
  return {
    organizationId: ORG,
    propertyId: null,
    version,
    overriddenFields: [],
    ...overrides,
  }
}

/** A server selection, made the way the preview makes one. */
function select(
  f: DeliveryFacts,
  snap: ReplyLibrarySnapshot,
  ref: string,
  options: Readonly<{ tag?: string; wordingKey?: string; signOff?: number }> = {},
): TemplateSelection {
  const language = parseCanonicalReplyLanguageTag(options.tag ?? 'en-Latn')!
  const input = {
    review: {
      id: f.reviewId,
      organizationId: f.organizationId,
      propertyId: f.propertyId,
      rating: f.rating as Review['rating'],
      reviewerName: f.reviewerDisplayName,
    },
    snapshot: snap,
    language,
    kind: f.original === null ? ('rating_only' as const) : ('text' as const),
    key: f.key,
  }
  const option = templateOptions(input).find((item) => item.template.ref === ref)
  if (!option) throw Error('missing option ' + ref)
  const choices = option.frame
    ? {
        closing: 0,
        contactSentence: 0,
        emoji: 0,
        signOff: options.signOff ?? 0,
        includeContact: option.frame.resolved.contact !== null,
      }
    : null
  return renderTemplate(
    input,
    option,
    options.wordingKey ?? option.wordings[0]!.key,
    choices,
  )
}

function made(
  f: DeliveryFacts,
  snap: ReplyLibrarySnapshot,
  selection: TemplateSelection,
  target: ReplyTemplateLanguageTarget = PROPERTY_DEFAULT,
): LibraryLoadChoice {
  const choice = makeLibraryLoadChoice(f, snap, selection, target)
  if (!choice) throw Error('expected a choice')
  return choice
}

describe('libraryLoadChoiceSchema', () => {
  const written = () =>
    made(facts(), snapshot(), select(facts(), snapshot(), 'builtin:MIX'))

  it('keeps references only, inside the reply_local_selections constraints', () => {
    const choice = written()
    const json = JSON.stringify(choice)
    const forbidden = [
      'text',
      'body',
      'rating',
      'star',
      'contact',
      'signature',
      'actor',
      'operationId',
      'token',
      'requestKey',
      'preparation',
      'title',
      'voice',
      'data',
    ]
    expect(Object.keys(choice).filter((key) => forbidden.includes(key))).toEqual([])
    expect(choice.version).toBe(1)
    expect(Buffer.byteLength(json)).toBeGreaterThanOrEqual(16)
    expect(Buffer.byteLength(json)).toBeLessThanOrEqual(8192)
    expect(json).not.toContain('Emma')
    expect(choice).toMatchObject({
      identity: { layer: 'builtin', ref: 'builtin:MIX', revision: expect.any(Number) },
      target: PROPERTY_DEFAULT,
      languageTag: 'en-Latn',
      languageGroup: 'en-Latn',
      inputVersion: INPUT,
      frame: null,
      brandVersion: 4,
    })
  })

  it.each(['text', 'title', 'voice', 'data', 'actor', 'star', 'rating'])(
    'rejects an extra %s field',
    (field) => {
      expect(
        libraryLoadChoiceSchema.safeParse({ ...written(), [field]: 'x' }).success,
      ).toBe(false)
    },
  )

  it('rejects another version, an explicit target and a group unlike the tag', () => {
    const choice = written()
    for (const bad of [
      { ...choice, version: 2 },
      { ...choice, target: { kind: 'explicit', tag: 'en-Latn' } },
      { ...choice, languageGroup: 'es-Latn' },
      { ...choice, identity: { ...choice.identity, catalogue: 'other' } },
      { ...choice, wordingKey: '' },
      { ...choice, inputVersion: 'not-a-uuid' },
    ])
      expect(libraryLoadChoiceSchema.safeParse(bad).success).toBe(false)
  })
})

describe('written library loads', () => {
  it('makes and reads back the same body with only the wording order', () => {
    const f = facts()
    const snap = snapshot()
    const selection = select(f, snap, 'builtin:MIX', { wordingKey: '2' })
    const choice = made(f, snap, selection)

    const read = readLibraryLoadChoice(f, snap, choice)

    expect(read).not.toBeNull()
    expect(read!.text).toBe(selection.text)
    expect(read!.selection).toEqual(selection)
    expect(read!.frame).toBeNull()
    expect(read!.choice).toEqual(choice)
    expect(read!.rotation).toHaveLength(1)
    expect(read!.rotation[0]!.option).toBe('2')
    expect(read!.rotation[0]!.set.keys).toEqual(['1', '2', '3'])
  })

  it('never stores a frame for written input, however the selection arrives', () => {
    const f = rating(5)
    const ratingSelection = select(f, snapshot(), 'builtin:RO5')
    expect(
      makeLibraryLoadChoice(facts(), snapshot(), ratingSelection, PROPERTY_DEFAULT),
    ).toBe(null)
  })

  it('refuses a selection whose words differ from the locked snapshot', () => {
    const f = facts()
    const selection = select(f, snapshot(), 'builtin:MIX')
    for (const tampered of [
      { ...selection, text: selection.text + ' Extra.' },
      { ...selection, wordingKey: '9' },
      { ...selection, title: 'Other' },
      { ...selection, identity: { ...selection.identity, revision: 99 } },
    ] as TemplateSelection[])
      expect(makeLibraryLoadChoice(f, snapshot(), tampered, PROPERTY_DEFAULT)).toBeNull()
  })

  it('refuses unavailable, unknown or mismatched sources', () => {
    const f = facts()
    const snap = snapshot()
    const choice = made(f, snap, select(f, snap, 'builtin:MIX'))
    const refused: DeliveryFacts[] = [
      facts({ originalStatus: 'original_unavailable', original: null }),
      facts({ originalStatus: 'no_comment', original: WRITTEN }),
      facts({ sourceEpoch: 2 }),
      facts({ rating: 7 }),
      facts({ key: new Uint8Array() }),
      facts({ versions: { account: 1, property: 0 } }),
      facts({ brandVersion: 5 }),
    ]
    for (const other of refused)
      expect(readLibraryLoadChoice(other, snap, choice)).toBeNull()
    expect(
      readLibraryLoadChoice(f, snapshot({ sourceEpoch: undefined }), choice),
    ).toBeNull()
    expect(readLibraryLoadChoice(f, snap, { ...choice, version: 2 })).toBeNull()
    expect(readLibraryLoadChoice(f, snap, null)).toBeNull()
    expect(readLibraryLoadChoice(f, snap, 'choice')).toBeNull()
  })

  it('retires a wording that is removed or hidden', () => {
    const template = custom({
      reviewKind: 'text',
      starsMin: 4,
      starsMax: 5,
      title: 'Warm thanks',
      wordings: [
        {
          key: 'a',
          languageGroup: 'en-Latn',
          body: 'Thank you for your kind words about the team.',
        },
        {
          key: 'b',
          languageGroup: 'en-Latn',
          body: 'We are glad the team made your stay easy.',
        },
      ],
    })
    const snap = snapshot({ propertyTemplates: [template] })
    const f = facts()
    const choice = made(
      f,
      snap,
      select(f, snap, `template:${TEMPLATE}`, { wordingKey: 'b' }),
    )
    expect(choice.identity).toEqual({
      layer: 'property',
      ref: `template:${TEMPLATE}`,
      revision: 1,
      templateId: TEMPLATE,
      revisionId: REVISION,
    })
    expect(readLibraryLoadChoice(f, snap, choice)).not.toBeNull()

    const removed = snapshot({
      propertyTemplates: [{ ...template, wordings: template.wordings.slice(0, 1) }],
    })
    const hidden = snapshot({
      propertyTemplates: [template],
      visibility: [{ propertyId: PROPERTY, ref: `template:${TEMPLATE}` }],
    })
    const outOfRange = snapshot({ propertyTemplates: [{ ...template, starsMax: 4 }] })
    expect(readLibraryLoadChoice(f, removed, choice)).toBeNull()
    expect(readLibraryLoadChoice(f, hidden, choice)).toBeNull()
    expect(readLibraryLoadChoice(f, outOfRange, choice)).toBeNull()
  })
})

describe('exact revision identity', () => {
  const f = rating(1)
  const override = custom()
  const base = custom({ id: BASE, propertyId: null, revisionId: BASE_REVISION })
  // A property override of the account base keeps the base's reference.
  const overriding = { ...override, basedOnTemplateId: BASE }

  it('rejects the account base exposed by a reset under the same reference', () => {
    const before = snapshot({ accountTemplates: [base], propertyTemplates: [overriding] })
    const choice = made(f, before, select(f, before, `template:${BASE}`))
    expect(choice.identity).toMatchObject({ layer: 'property', templateId: TEMPLATE })

    const reset = snapshot({ accountTemplates: [base] })
    const read = readLibraryLoadChoice(f, reset, choice)
    expect(
      templateOptions({
        review: {
          id: REVIEW,
          organizationId: ORG,
          propertyId: PROPERTY,
          rating: 1,
          reviewerName: 'Emma',
        },
        snapshot: reset,
        language: parseCanonicalReplyLanguageTag('en-Latn')!,
        kind: 'rating_only',
        key: KEY,
      }).map((item) => item.template.ref),
    ).toContain(`template:${BASE}`)
    expect(read).toBeNull()
  })

  it('rejects an identical override recreated at revision one', () => {
    const before = snapshot({ accountTemplates: [base], propertyTemplates: [overriding] })
    const choice = made(f, before, select(f, before, `template:${BASE}`))
    const recreated = snapshot({
      accountTemplates: [base],
      propertyTemplates: [
        {
          ...overriding,
          id: '91000000-0000-4000-8000-00000000000a',
          revisionId: '91000000-0000-4000-8000-00000000000b',
        },
      ],
    })
    expect(readLibraryLoadChoice(f, recreated, choice)).toBeNull()
  })

  it('rejects a new revision of the same template', () => {
    const snap = snapshot({ propertyTemplates: [override] })
    const choice = made(f, snap, select(f, snap, `template:${TEMPLATE}`))
    const edited = snapshot({
      propertyTemplates: [
        { ...override, revision: 2, revisionId: '91000000-0000-4000-8000-00000000000c' },
      ],
    })
    expect(readLibraryLoadChoice(f, edited, choice)).toBeNull()
  })
})

describe('rating library loads', () => {
  it('stores the digest, versions and approved indices and rotates each part', () => {
    const f = rating(5)
    const snap = snapshot()
    const selection = select(f, snap, 'builtin:RO5', { wordingKey: '3', signOff: 2 })
    const choice = made(f, snap, selection)

    expect(choice.frame).toEqual({
      digest: selection.voice!.digest,
      versions: { account: 0, property: 0 },
      indices: { contactSentence: 0, closing: 0, signOff: 2, emoji: 0 },
    })
    const read = readLibraryLoadChoice(f, snap, choice)!
    expect(read.text).toBe(selection.text)
    expect(read.frame?.version).toBe(selection.voice!.digest)
    expect(read.rotation.map((item) => item.option)).toEqual(['3', '2'])
    expect(read.rotation[1]!.set).toEqual(
      frameOptions(
        { account: 0, property: 0 },
        read.frame!.resolved.scope.scenario,
        read.frame!.resolved.languageGroup,
        'signOff',
        3,
      ),
    )
  })

  it('refuses an index beyond the approved option count', () => {
    const f = rating(5)
    const snap = snapshot()
    const choice = made(f, snap, select(f, snap, 'builtin:RO5'))
    const frame = choice.frame!
    for (const indices of [
      { ...frame.indices, signOff: 3 },
      { ...frame.indices, contactSentence: 1 },
      { ...frame.indices, closing: 1 },
      { ...frame.indices, emoji: 1 },
    ])
      expect(
        readLibraryLoadChoice(f, snap, { ...choice, frame: { ...frame, indices } }),
      ).toBeNull()
    expect(readLibraryLoadChoice(f, snap, { ...choice, frame: null })).toBeNull()
    expect(
      readLibraryLoadChoice(f, snap, {
        ...choice,
        frame: { ...frame, digest: 'f'.repeat(64) },
      }),
    ).toBeNull()
  })

  it('survives an unrelated voice version change and rotates under the new versions', () => {
    const before = snapshot({ accountVoice: accountVoice(1) })
    const f1 = rating(3, { versions: { account: 1, property: 0 } })
    const selection = select(f1, before, 'builtin:RO3', { signOff: 1 })
    const choice = made(f1, before, selection)

    const after = snapshot({
      accountVoice: accountVoice(2, {
        overriddenFields: ['visitWordKey'],
        visitWordKey: 'visit',
      }),
    })
    const f2 = rating(3, { versions: { account: 2, property: 0 } })
    const read = readLibraryLoadChoice(f2, after, choice)

    expect(read).not.toBeNull()
    expect(read!.text).toBe(selection.text)
    expect(read!.choice.frame?.versions).toEqual({ account: 1, property: 0 })
    expect(read!.rotation[1]!.set.setKey).not.toBe(
      frameOptions(
        { account: 1, property: 0 },
        read!.frame!.resolved.scope.scenario,
        read!.frame!.resolved.languageGroup,
        'signOff',
        3,
      ).setKey,
    )
  })

  it('retires the choice when an effective outer part changes', () => {
    const before = snapshot({ accountVoice: accountVoice(1) })
    const f1 = rating(3, { versions: { account: 1, property: 0 } })
    const choice = made(f1, before, select(f1, before, 'builtin:RO3', { signOff: 2 }))
    const f2 = rating(3, { versions: { account: 2, property: 0 } })
    const signer = snapshot({
      accountVoice: accountVoice(2, {
        overriddenFields: ['signerName'],
        signerName: 'Maya',
      }),
    })
    const fewer = snapshot({
      accountVoice: accountVoice(2, {
        localized: {
          'en-Latn': { signOffWords: { positive: ['Warmly'], negative: ['Warmly'] } },
        },
      }),
    })
    expect(readLibraryLoadChoice(f2, signer, choice)).toBeNull()
    expect(readLibraryLoadChoice(f2, fewer, choice)).toBeNull()
  })

  it('reads a frame against a changed property name as a different frame', () => {
    const f = rating(5)
    const choice = made(f, snapshot(), select(f, snapshot(), 'builtin:RO5'))
    expect(
      readLibraryLoadChoice(f, snapshot({ propertyName: 'Bay Hotel' }), choice),
    ).toBeNull()
  })

  it('advances the returned rotation once per order', async () => {
    const f = rating(5)
    const snap = snapshot()
    const read = readLibraryLoadChoice(
      f,
      snap,
      made(f, snap, select(f, snap, 'builtin:RO5')),
    )!
    const inserted: unknown[] = []
    const tx = {
      insert: () => ({
        values: (value: unknown) => {
          inserted.push(value)
          return { onConflictDoUpdate: async () => undefined }
        },
      }),
    }
    await advanceLibraryRotation(
      tx as never,
      { organizationId: ORG, propertyId: PROPERTY },
      read.rotation,
    )
    expect(inserted).toHaveLength(2)
  })
})

describe('target language', () => {
  const spanish = mapReplyLanguageMetadata('es')
  const guestTag = spanish.status === 'supported' ? spanish.language!.tag : 'none'
  const spanishText =
    'La estancia fue excelente y todo el personal fue muy amable y atento.'

  it('resolves the property default exactly and retires it when the default changes', () => {
    const f = facts()
    const choice = made(f, snapshot(), select(f, snapshot(), 'builtin:MIX'))
    expect(
      readLibraryLoadChoice(f, snapshot({ defaultReplyLanguage: 'es-Latn' }), choice),
    ).toBeNull()
    expect(
      readLibraryLoadChoice(f, snapshot({ defaultReplyLanguage: null }), choice),
    ).toBeNull()
    expect(
      makeLibraryLoadChoice(
        f,
        snapshot({ defaultReplyLanguage: 'es-Latn' }),
        select(f, snapshot(), 'builtin:MIX'),
        PROPERTY_DEFAULT,
      ),
    ).toBeNull()
  })

  it('uses the review metadata exactly for a written review', () => {
    const f = facts({ original: spanishText, reviewLanguage: 'es' })
    const selection = select(f, snapshot(), 'builtin:MIX', { tag: guestTag })
    const choice = made(f, snapshot(), selection, REVIEW_LANGUAGE)
    expect(choice.languageTag).toBe(guestTag)
    // Metadata decides, so a changed input version need not retire the choice.
    expect(
      readLibraryLoadChoice({ ...f, replyInputVersion: OTHER_INPUT }, snapshot(), choice)
        ?.text,
    ).toBe(selection.text)
  })

  it('keeps a refused-metadata fallback to the property only for the same input', () => {
    const f = facts({ original: spanishText, reviewLanguage: 'es' })
    const choice = made(
      f,
      snapshot(),
      select(f, snapshot(), 'builtin:MIX'),
      REVIEW_LANGUAGE,
    )
    expect(choice.languageTag).toBe('en-Latn')
    expect(readLibraryLoadChoice(f, snapshot(), choice)).not.toBeNull()
    expect(
      readLibraryLoadChoice({ ...f, replyInputVersion: OTHER_INPUT }, snapshot(), choice),
    ).toBeNull()
    // A third language is neither the metadata nor the property fallback.
    const multilingual = snapshot({
      propertyTemplates: [
        custom({
          reviewKind: 'text',
          starsMin: 5,
          starsMax: 5,
          wordings: [
            { key: 'a', languageGroup: 'fr-Latn', body: 'Merci pour votre avis.' },
          ],
        }),
      ],
    })
    const french = select(f, multilingual, `template:${TEMPLATE}`, { tag: 'fr-Latn' })
    expect(makeLibraryLoadChoice(f, multilingual, french, REVIEW_LANGUAGE)).toBeNull()
  })

  it('keeps a server-detected tag without metadata only for the unchanged input', () => {
    const f = facts({ original: spanishText })
    const selection = select(f, snapshot(), 'builtin:MIX', { tag: 'es-Latn' })
    const choice = made(f, snapshot(), selection, REVIEW_LANGUAGE)
    expect(readLibraryLoadChoice(f, snapshot(), choice)?.text).toBe(selection.text)
    expect(
      readLibraryLoadChoice({ ...f, replyInputVersion: OTHER_INPUT }, snapshot(), choice),
    ).toBeNull()
    // The same detected tag never stands for a property-default target.
    expect(makeLibraryLoadChoice(f, snapshot(), selection, PROPERTY_DEFAULT)).toBeNull()
  })

  it('uses the property default for a malformed tag or a rating alone', () => {
    const f = facts({ original: spanishText, reviewLanguage: 'x-private' })
    expect(
      makeLibraryLoadChoice(
        f,
        snapshot(),
        select(f, snapshot(), 'builtin:MIX', { tag: 'es-Latn' }),
        REVIEW_LANGUAGE,
      ),
    ).toBeNull()
    expect(
      made(f, snapshot(), select(f, snapshot(), 'builtin:MIX'), REVIEW_LANGUAGE)
        .languageTag,
    ).toBe('en-Latn')
    const r = rating(5, { reviewLanguage: 'es' })
    expect(
      makeLibraryLoadChoice(
        r,
        snapshot(),
        select(r, snapshot(), 'builtin:RO5', { tag: 'es-Latn' }),
        REVIEW_LANGUAGE,
      ),
    ).toBeNull()
    expect(
      made(r, snapshot(), select(r, snapshot(), 'builtin:RO5'), REVIEW_LANGUAGE).target,
    ).toEqual(REVIEW_LANGUAGE)
  })
})

describe('templateSource', () => {
  const now = new Date('2026-12-16T00:00:00.000Z')
  const review = (text: string | null, translatedText: string | null = null) => ({
    contentExpiresAt: new Date('2027-01-01T00:00:00.000Z'),
    sourceEpoch: 1,
    text,
    translatedText,
    rating: 4 as const,
  })

  it('withholds an unsplit legacy envelope that mixes two languages', () => {
    for (const text of [
      '(Translated by Google) Great stay\n\n(Original)\nTolle Unterkunft',
      'Tolle Unterkunft\n\n(Translated by Google)\nGreat stay',
    ])
      expect(templateSource(review(text), snapshot(), now)).toHaveProperty('reason')
  })

  it('keeps a split original, a translation-only envelope and a rating alone', () => {
    expect(
      templateSource(review('  Tolle Unterkunft ', 'Great stay'), snapshot(), now),
    ).toEqual({
      original: 'Tolle Unterkunft',
      kind: 'text',
    })
    expect(templateSource(review(null, 'Great stay'), snapshot(), now)).toHaveProperty(
      'reason',
    )
    expect(templateSource(review(null), snapshot(), now)).toEqual({
      original: null,
      kind: 'rating_only',
    })
  })
})
