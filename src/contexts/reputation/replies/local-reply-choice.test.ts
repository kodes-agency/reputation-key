import { describe, expect, it, vi } from 'vitest'
import { organizationId, propertyId } from '#/shared/domain/ids'
import { BUILTIN_REPLY_VOICE, resolveVoice } from '#/shared/reply-library/reply-voice'
import {
  EMPTY_SCENARIO_STATE,
  type ScenarioSettings,
  type ScenarioState,
} from '#/shared/reply-library/scenario-settings'
import { BUILTIN_REPLY_VOICE_LANGUAGE_GROUPS as languages } from '#/shared/reply-library/reply-voice-language-groups'
import { LOCAL_REPLY_CATALOGUE } from '#/shared/reply-library/local-reply-catalogue'
import { localReplyTargetSchema } from './reply-delivery.contracts'
import { writerFrameProof } from '../library/scenario-frame.server'
import {
  decideReplyRoute,
  prepareLocalChoice,
  readLocalChoice,
  localLanguageChoices,
  type LocalReplyFacts,
} from './local-reply-choice.server'
import { renderedDetailReferences, currentDetails } from './reply-detail-authority.server'

const policy = vi.hoisted(() => ({ approved: true }))
// Exercise the whole catalogue without promoting any provisional entry in production.
vi.mock(import('#/shared/reply-library/local-reply-catalogue'), async (load) => {
  const real = await load()
  const approved = JSON.parse(
    JSON.stringify(real.LOCAL_REPLY_CATALOGUE).replaceAll('"provisional"', '"approved"'),
  )
  return {
    ...real,
    get LOCAL_REPLY_CATALOGUE() {
      return policy.approved ? approved : real.LOCAL_REPLY_CATALOGUE
    },
  }
})
const org = organizationId('org')
const prop = propertyId('84000000-0000-4000-8000-000000000001')
const signer = 'a3333333-4444-4444-8888-222222222222'
const contact = 'a3333333-4444-4444-8888-111111111111'
const explicit = { kind: 'explicit', tag: 'en-Latn' } as const
const source: LocalReplyFacts = {
  organizationId: org,
  propertyId: prop,
  propertyName: 'Pier Hotel',
  brandVersion: 1,
  key: Buffer.alloc(32, 7),
  state: EMPTY_SCENARIO_STATE,
  voice: resolveVoice(BUILTIN_REPLY_VOICE, null, null),
  versions: { account: 2, property: 3 },
  reviewerDisplayName: 'Emma',
  rating: 5,
  original: null,
  originalStatus: 'no_comment',
  reviewLanguage: null,
  propertyLanguage: null,
}
const readOrder = vi.fn(async (): Promise<string[]> => [])
const phrase = {
  ...source,
  originalStatus: 'original_present',
  original: 'Great haircut!',
} as const
function configured(settings: ScenarioSettings): ScenarioState {
  return {
    ...EMPTY_SCENARIO_STATE,
    details: [
      {
        kind: 'signer',
        id: signer,
        label: 'Manager',
        revision: 2,
        forms: { all: { name: 'Maya', title: 'General Manager' } },
      },
      {
        kind: 'contact',
        id: contact,
        label: 'Office',
        revision: 3,
        forms: { all: 'office@example.com' },
      },
    ],
    rows: [{ scenario: 'money', topic: 'base', language: 'all', settings }],
  }
}
describe('a local selection is checked against the exact source, never inferred from its target', () => {
  it.each(['en', 'en-Latn-US', 'all', 'EN-LATN', 'de-Latn', '', null])(
    'rejects explicit %s',
    (tag) => {
      expect(localReplyTargetSchema.safeParse({ kind: 'explicit', tag }).success).toBe(
        false,
      )
    },
  )
  it('keeps strict, disjoint variants', () => {
    expect(localReplyTargetSchema.safeParse({ ...explicit, consent: true }).success).toBe(
      false,
    )
    expect(
      localReplyTargetSchema.safeParse({ kind: 'property_default', tag: 'en-Latn' })
        .success,
    ).toBe(false)
  })
  it('withholds on missing meaning, mixed envelopes, a forged rating or overlong phrase', () => {
    for (const original of [
      'Great haircut?',
      'Great haircut! Charge twice',
      'Great haircut! 🙁',
      'Not great',
      '“Great haircut!”',
      null,
    ]) {
      expect(decideReplyRoute({ ...phrase, original })).toEqual({ kind: 'manual' })
    }
    expect(
      decideReplyRoute({ ...source, originalStatus: 'original_unavailable' }),
    ).toEqual({ kind: 'manual' })
    expect(decideReplyRoute({ ...source, original: 'Incomplete' })).toEqual({
      kind: 'manual',
    })
    for (const original of [
      'Great haircut! Charged twice',
      'A wonderful haircut until I saw two identical charges.',
    ])
      expect(decideReplyRoute({ ...phrase, original })).toEqual({ kind: 'written' })
  })
  it('keeps the explicit selection, metadata and reply tag separate', async () => {
    for (const facts of [source, phrase]) {
      const ready = await prepareLocalChoice(
        facts,
        { target: { kind: 'explicit', tag: 'es-Latn' } },
        readOrder,
      )
      expect(ready).toMatchObject({
        status: 'ready',
        guestLanguage: null,
        choice: { target: { kind: 'explicit', tag: 'es-Latn' }, languageTag: 'es-Latn' },
      })
      if (ready.status !== 'ready') throw Error('missing local')
      expect(readLocalChoice(facts, ready.route, ready.choice)).toEqual(ready)
      expect(
        readLocalChoice(
          { ...facts, originalStatus: 'original_unavailable' },
          ready.route,
          ready.choice,
        ),
      ).toBeNull()
      expect(
        readLocalChoice(facts, ready.route, { ...ready.choice, wordingRevision: 19 }),
      ).toBeNull()
      expect(
        readLocalChoice(facts, ready.route, { ...ready.choice, actor: 'admin' }),
      ).toBeNull()
      expect(
        readLocalChoice(facts, ready.route, {
          ...ready.choice,
          indices: { ...ready.choice.indices, signOff: 97 },
        }),
      ).toBeNull()
    }
    expect(
      await prepareLocalChoice(
        { ...phrase, reviewLanguage: 'en-US' },
        { target: explicit },
        readOrder,
      ),
    ).toMatchObject({ guestLanguage: 'en-Latn-US' })
    expect(
      await prepareLocalChoice(
        { ...source, reviewLanguage: 'en-US' },
        { target: explicit },
        readOrder,
      ),
    ).toMatchObject({ guestLanguage: null })
  })
  it('offers no guessed language or meaning', async () => {
    for (const facts of [source, phrase]) {
      expect(
        await prepareLocalChoice(
          facts,
          { target: { kind: 'review_language' } },
          readOrder,
        ),
      ).toMatchObject({ status: 'unavailable', reason: 'choose_language' })
    }
    expect(
      await prepareLocalChoice(
        { ...phrase, propertyLanguage: 'es-Latn' },
        { target: { kind: 'property_default' } },
        readOrder,
      ),
    ).toMatchObject({ status: 'unavailable' })
    expect(
      await prepareLocalChoice(
        { ...source, propertyLanguage: 'es-Latn' },
        { target: { kind: 'property_default' } },
        readOrder,
      ),
    ).toMatchObject({ status: 'ready', choice: { languageTag: 'es-Latn' } })
    expect(localLanguageChoices({ ...phrase, original: 'Great haircut?' })).toEqual([])
    expect(localLanguageChoices(phrase)).toContain('en-Latn')
  })
  it('distinguishes missing reviewed wording from a style conflict', async () => {
    const noRead = vi.fn(async (): Promise<string[]> => [])
    policy.approved = false
    try {
      expect(await prepareLocalChoice(phrase, { target: explicit }, noRead)).toEqual({
        status: 'unavailable',
        reason: 'unavailable',
      })
      expect(localLanguageChoices(phrase)).toEqual([])
      expect(noRead).not.toHaveBeenCalled()
    } finally {
      policy.approved = true
    }
  })

  it('withholds the guest language on conflicting metadata until an explicit target is chosen', async () => {
    const facts = { ...phrase, original: '¡Qué buen corte!', reviewLanguage: 'en' }
    expect(
      await prepareLocalChoice(facts, { target: { kind: 'review_language' } }, readOrder),
    ).toEqual({ status: 'unavailable', reason: 'choose_language' })
    expect(
      await prepareLocalChoice(facts, { target: explicit }, readOrder),
    ).toMatchObject({
      status: 'ready',
      guestLanguage: null,
      choice: { languageTag: 'en-Latn' },
    })
    expect(
      await prepareLocalChoice(
        { ...facts, reviewLanguage: 'es-ES' },
        { target: { kind: 'review_language' } },
        readOrder,
      ),
    ).toMatchObject({ status: 'ready', guestLanguage: 'es-Latn-ES' })
  })
  it('rejects a style or opening without approved copy, without advancing rotation', async () => {
    const state = (settings: ScenarioSettings) => ({
      ...EMPTY_SCENARIO_STATE,
      rows: [{ scenario: 'praise', language: 'all', topic: 'base', settings }] as const,
    })
    const input = { target: explicit }
    const noRead = vi.fn(async (): Promise<string[]> => [])
    for (const [settings, reason] of [
      [
        { opening: 'acknowledgement', length: { min: 7, max: 40 } },
        'phrase_opening_unavailable',
      ],
      [{ length: { min: 15, max: 40 } }, 'phrase_style_unavailable'],
    ] as const) {
      const data = { ...phrase, state: state(settings) }
      expect(await prepareLocalChoice(data, input, noRead)).toMatchObject({
        status: 'unavailable',
        reason,
      })
      expect(localLanguageChoices(data)).not.toContain('en-Latn')
    }
    expect(noRead).not.toHaveBeenCalled()
  })
  it.each(languages.flatMap((tag) => [true, false].map((split) => ({ tag, split }))))(
    'rechecks all five star ratings and rendered words in $tag (split=$split)',
    async ({ tag, split }) => {
      for (const rating of [1, 2, 3, 4, 5]) {
        const facts = {
          ...source,
          rating,
          state: { ...EMPTY_SCENARIO_STATE, splitLow: split, splitHigh: split },
        }
        const result = await prepareLocalChoice(
          facts,
          { target: { kind: 'explicit', tag } },
          readOrder,
        )
        expect(result.status).toBe('ready')
        if (result.status !== 'ready') continue
        expect(result.scenario).toBe(
          rating === 3
            ? 'stars_3'
            : split
              ? 'star_' + rating
              : rating < 3
                ? 'stars_1_2'
                : 'stars_4_5',
        )
        expect(result.text).toContain(
          LOCAL_REPLY_CATALOGUE.ratingBodies.find((b) => b.id === result.choice.wordingId)
            ?.text[tag]?.text,
        )
        expect(readLocalChoice(facts, result.route, result.choice)?.text).toBe(
          result.text,
        )
        expect(
          readLocalChoice(
            { ...facts, versions: { account: 4, property: 5 } },
            result.route,
            result.choice,
          )?.text,
        ).toBe(result.text)
        expect(
          readLocalChoice({ ...facts, brandVersion: 5 }, result.route, result.choice),
        ).toBeNull()
        expect(
          readLocalChoice(
            { ...facts, rating: rating === 1 ? 2 : 1 },
            result.route,
            result.choice,
          ),
        ).toBeNull()
        expect(result.choice).not.toHaveProperty('rating')
        expect(result.choice.scenario).toBeNull()
      }
    },
  )
  it('chooses by the prior property order only during preview and never on replay', async () => {
    const rotating = {
      ...source,
      state: {
        ...source.state,
        rows: [
          {
            scenario: 'stars_4_5',
            language: 'all',
            topic: 'base',
            settings: { variety: true },
          },
        ] as const,
      },
    }
    const first = await prepareLocalChoice(rotating, { target: explicit }, readOrder)
    if (first.status !== 'ready') throw Error()
    const next = await prepareLocalChoice(rotating, { target: explicit }, async (set) =>
      set.keys.includes(first.choice.wordingId) ? [first.choice.wordingId] : [],
    )
    if (next.status !== 'ready') throw Error()
    expect(next.choice.wordingId).not.toEqual(first.choice.wordingId)
    expect(readLocalChoice(rotating, first.route, first.choice)?.text).toEqual(first.text)
  })
  it('retains the acknowledged sign-off even if local template rotation would pick another', async () => {
    const facts = {
      ...phrase,
      original: 'You charged my credit card twice this weekend.',
      state: configured({
        signature: { action: 'use', value: signer },
        closing: { action: 'omit' },
      }),
      reviewLanguage: 'en-US',
    }
    const fallback = {
      scenario: 'money',
      topic: null,
      languageTag: 'en-Latn-US',
      shorter: 32,
    } as const
    const target = { kind: 'review_language' } as const
    const indices = {
      opening: 0,
      contactSentence: 0,
      closing: -1,
      signOff: 1,
      emoji: 0,
    } as const
    const frame = writerFrameProof({ ...facts, ...fallback }, indices)
    if (!frame) throw Error('Expected the signed predecessor to be available')
    const pinned = { signOff: indices.signOff, signerDigest: frame.signerDigest }
    const result = await prepareLocalChoice(
      facts,
      { target, fallback },
      readOrder,
      pinned,
    )
    if (result.status !== 'ready') throw Error(result.reason)
    expect(result.choice.indices.signOff).toBe(1)
    expect(result.text).toContain('Kind regards,\nMaya, General Manager')
    expect(readLocalChoice(facts, result.route, result.choice)?.text).toBe(result.text)
    for (const mismatch of [
      undefined,
      { ...pinned, signOff: 2 },
      { ...pinned, signerDigest: 'a'.repeat(64) },
    ]) {
      expect(
        await prepareLocalChoice(facts, { target, fallback }, readOrder, mismatch),
      ).toMatchObject({ status: 'unavailable' })
    }
    const removed = { ...facts, state: configured({ signature: { action: 'omit' } }) }
    expect(
      await prepareLocalChoice(removed, { target, fallback }, readOrder, pinned),
    ).toMatchObject({ status: 'unavailable' })
  })
  it('requires a real dedicated decision and attaches the exact current contact and signer with the full language', async () => {
    const state = configured({
      signature: { action: 'use', value: signer },
      contact: { action: 'use', value: contact },
    })
    const facts = {
      ...phrase,
      original: 'You charged my credit card twice this weekend.',
      state,
      reviewLanguage: 'en-US',
    }
    const fallback = {
      scenario: 'money',
      topic: null,
      languageTag: 'en-Latn-US',
    } as const
    const target = { kind: 'review_language' } as const
    expect(await prepareLocalChoice(facts, { target }, readOrder)).toMatchObject({
      status: 'unavailable',
    })
    expect(
      await prepareLocalChoice(facts, { target: explicit, fallback }, readOrder),
    ).toMatchObject({ status: 'unavailable' })
    const result = await prepareLocalChoice(facts, { target, fallback }, readOrder)
    if (result.status !== 'ready') throw Error(result.reason)
    expect(result).toMatchObject({
      route: 'explicit_template',
      scenario: 'money',
      guestLanguage: 'en-Latn-US',
    })
    expect(result.text).toContain('office@example.com')
    expect(result.text).toContain('Maya, General Manager')
    expect(result.text).not.toMatch(/welcome|again|💛/iu)
    expect(JSON.stringify(result.choice)).not.toMatch(
      /office|Maya|operationId|draftingEpoch/u,
    )
    const blocks = renderedDetailReferences(facts, result)
    expect(blocks).toHaveLength(2)
    for (const block of blocks ?? []) {
      expect(block.attachedLanguageTag).toBe('en-Latn-US')
      const found = currentDetails(state)({ kind: block.kind, ...block.source! })
      expect(found).toEqual({
        status: 'confirmed',
        rendered: Array.from(result.text)
          .slice(block.ranges[0]?.start, block.ranges[0]?.end)
          .join(''),
      })
    }
    expect(
      renderedDetailReferences(facts, {
        ...result,
        text: result.text + ' Maya, General Manager',
      }),
    ).toBeNull()
    expect(
      readLocalChoice(
        {
          ...facts,
          state: { ...state, details: state.details.map((d) => ({ ...d, revision: 9 })) },
        },
        result.route,
        result.choice,
      ),
    ).toBeNull()
    expect(readLocalChoice(facts, 'short_phrase', result.choice)).toBeNull()
  })
})
