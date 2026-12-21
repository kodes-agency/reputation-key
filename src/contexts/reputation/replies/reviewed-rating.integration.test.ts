import { randomUUID } from 'node:crypto'
import { and, eq, sql } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { propertyReplyVoices } from '#/shared/db/schema/reply-library.schema'
import { reviewSourceContents as contents } from '#/shared/db/schema/review-source-content.schema'
import {
  replyScenarioVoices,
  replyVoiceDetails,
} from '#/shared/db/schema/reply-scenario-voice.schema'
import {
  LANGUAGES,
  STARS,
  WORDING,
  expectedReply,
  ratingSetup,
  variantCount,
  type Lang,
  type Mode,
  type RatingCase,
  type Stars,
} from './reviewed-rating.test-fixtures'
import { LOCAL_REPLY_CATALOGUE } from '#/shared/reply-library/local-reply-catalogue'

const MATRIX_TIMEOUT_MS = 90_000
const rejected = { _tag: 'ReviewError' }
const PROPERTY = 'Juniper House'
const group = (stars: Stars) =>
  stars <= 2 ? 'stars_1_2' : stars === 3 ? 'stars_3' : 'stars_4_5'

describe('reviewed rating replies through preview and acceptance on two web replicas', () => {
  let f: RatingCase
  beforeEach(async () => {
    f = await ratingSetup()
  })
  afterEach(async () => {
    await f?.rollBack()
  })

  async function readyPreview(stars: Stars, lang: Lang) {
    const base = await f.seedRating(stars, WORDING[lang].reviewer)
    const { p, requestKey } = await f.previewOn(base, lang)
    if (p.status !== 'local_preview') throw Error('no preview: ' + JSON.stringify(p))
    return { base, p, requestKey }
  }
  async function expectNoProvider() {
    expect(f.grant).not.toHaveBeenCalled()
    expect(f.classifier).not.toHaveBeenCalled()
    expect(f.clear).not.toHaveBeenCalled()
    const [count] = (
      await f.db.execute(
        sql`SELECT count(*)::int AS n FROM ai_operations WHERE organization_id=${f.org}`,
      )
    ).rows
    expect(count?.n).toBe(0)
  }

  it('states the expected wording independently of the shared model', () => {
    // Thanks in the body leaves out a closing that thanks again.
    expect(expectedReply('grouped', 1, 'en-Latn', 0).text).toBe(
      [
        'Dear Ana,',
        'Thank you for your rating.',
        'If you’d like to share more, you can reach us at frontdesk@example.com.',
        `Best regards,\n${PROPERTY} Management`,
      ].join('\n\n'),
    )
    expect(expectedReply('grouped', 1, 'en-Latn', 1).text).toBe(
      [
        'Dear Ana,',
        'We appreciate you taking a moment to rate us.',
        'If you’d like to share more, you can reach us at frontdesk@example.com.',
        `Sincerely,\n${PROPERTY} Management`,
      ].join('\n\n'),
    )
    expect(expectedReply('split', 4, 'bg-Cyrl', 2).text).toBe(
      [
        'Здравейте, Мария,',
        'Радваме се на четирите звезди и Ви благодарим, че отделихте време да ни оцените.',
        'Ако желаете да споделите повече, пишете ни на frontdesk@example.com.',
        'С благодарност,\nМая, управител',
      ].join('\n\n'),
    )
    expect(expectedReply('grouped', 3, 'es-Latn', 1).text).toBe(
      'Agradecemos que haya dedicado un momento a calificarnos.',
    )
  })

  const cases = (['grouped', 'split'] as const).flatMap((mode) =>
    LANGUAGES.map((lang) => [mode, lang] as [Mode, Lang]),
  )
  it.each(cases)(
    'previews and saves every reviewed %s variant in %s, word for word',
    async (mode, lang) => {
      await f.split(mode === 'split')
      const forbidden = WORDING[lang].seeded.forbidden
      for (const stars of STARS) {
        const turns = variantCount(mode, stars, lang)
        for (let turn = 0; turn < turns; turn++) {
          const want = expectedReply(mode, stars, lang, turn).text
          const { base, p, requestKey } = await readyPreview(stars, lang)
          expect(p).toMatchObject({
            reason: 'rating',
            scenario: mode === 'split' && stars !== 3 ? `star_${stars}` : group(stars),
            languageTag: lang,
            guestLanguage: null,
            text: want,
          })
          if (turn === 0) {
            // A preview reads the order without saving or advancing it.
            const before = await f.orders()
            const again = await f.previewOn(base, lang)
            expect(again.p).toMatchObject({ status: 'local_preview', text: want })
            expect(await f.orders()).toEqual(before)
            expect(await f.savedText(base)).toBeUndefined()
          }
          const saved = await f.acceptOn(base, requestKey, p)
          if (saved.status !== 'saved') throw Error('not saved')
          expect(saved.reply).toMatchObject({
            text: want,
            origin: 'local',
            aiGenerated: false,
            replyLanguageTag: lang,
            stateRevision: 1,
          })
          expect(await f.savedText(base)).toEqual({ text: want, origin: 'local' })
          for (const line of forbidden) expect(want).not.toContain(line)
        }
        // After a full cycle the oldest choice comes round again.
        const { p } = await readyPreview(stars, lang)
        expect(p.text).toBe(expectedReply(mode, stars, lang, turns).text)
      }
      await expectNoProvider()
    },
    MATRIX_TIMEOUT_MS,
  )

  it.each([
    ['en-Latn', 'Maya Rios', 'Thanks, Maya! 💛'],
    ['es-Latn', 'Maya Ríos', '¡Gracias, Maya! 💛'],
    ['bg-Cyrl', 'Мая Иванова', 'Благодарим, Мая! 💛'],
  ] as const)(
    'previews and saves the one-line %s property choice without extra parts',
    async (lang, reviewer, want) => {
      const omit = { action: 'omit' } as const
      await f.db
        .update(propertyReplyVoices)
        .set({
          overriddenFields: ['visitWordKey', 'emojiMode', 'emojiSet'],
          emojiMode: 'positive',
          emojiSet: ['💛'],
        })
        .where(eq(propertyReplyVoices.propertyId, f.property))
      await f.db
        .update(replyScenarioVoices)
        .set({
          signerId: null,
          settings: {
            register: 'conversational',
            opening: 'thanks',
            length: { min: 1, max: 2 },
            emojiMode: 'positive',
            useFirstName: true,
            namePlacement: 'in_sentence',
            greeting: omit,
            contact: omit,
            closing: omit,
            signature: omit,
          },
        })
        .where(
          and(
            eq(replyScenarioVoices.propertyId, f.property),
            eq(replyScenarioVoices.scenario, 'stars_4_5'),
          ),
        )
      const base = await f.seedRating(5, reviewer)
      const { p, requestKey } = await f.previewOn(base, lang)
      expect(p).toMatchObject({ status: 'local_preview', text: want, languageTag: lang })
      if (p.status !== 'local_preview') throw Error('Missing local preview')
      const adopted = await f.acceptOn(base, requestKey, p)
      expect(adopted).toMatchObject({
        status: 'saved',
        reply: { text: want, origin: 'local', aiGenerated: false },
      })
      expect(await f.savedText(base)).toEqual({ text: want, origin: 'local' })
      await expectNoProvider()
    },
  )

  it('keeps the signed variation at acceptance and replays a retry without rotating twice', async () => {
    const first = await readyPreview(5, 'en-Latn')
    const second = await readyPreview(5, 'en-Latn')
    const want = expectedReply('grouped', 5, 'en-Latn', 0).text
    expect(first.p.text).toBe(want)
    expect(second.p.text).toBe(want)
    const one = await f.acceptOn(first.base, first.requestKey, first.p)
    const order = await f.orders()
    expect(order.length).toBeGreaterThan(0)
    expect(await f.acceptOn(first.base, first.requestKey, first.p)).toEqual(one)
    expect(await f.orders()).toEqual(order)
    // The second preview predates the first save; it still saves its own words.
    const two = await f.acceptOn(second.base, second.requestKey, second.p)
    expect(two).toMatchObject({ status: 'saved', reply: { text: want } })
    const third = await readyPreview(5, 'en-Latn')
    expect(third.p.text).toBe(expectedReply('grouped', 5, 'en-Latn', 1).text)
    await expectNoProvider()
  })

  it('requires a fresh preview when the contact, the rating or the reviewed wording changes', async () => {
    const contact = await readyPreview(1, 'en-Latn')
    await f.db
      .update(replyVoiceDetails)
      .set({ forms: { all: 'reception@example.com' }, revision: 2 })
      .where(eq(replyVoiceDetails.id, f.contactId))
    await expect(
      f.acceptOn(contact.base, contact.requestKey, contact.p),
    ).rejects.toMatchObject(rejected)
    expect(await f.savedText(contact.base)).toBeUndefined()
    const fresh = await f.previewOn(contact.base, 'en-Latn')
    expect(fresh.p).toMatchObject({
      text: expectedReply('grouped', 1, 'en-Latn', 0).text.replace(
        'frontdesk@example.com',
        'reception@example.com',
      ),
    })

    const rating = await readyPreview(5, 'en-Latn')
    await f.db
      .update(contents)
      .set({ rating: 4 })
      .where(eq(contents.reviewId, rating.base.reviewId))
    await expect(
      f.acceptOn(rating.base, rating.requestKey, rating.p),
    ).rejects.toMatchObject(rejected)

    const omitted = await readyPreview(2, 'es-Latn')
    await f.db
      .update(replyScenarioVoices)
      .set({ settings: { variety: true, greeting: { action: 'omit' } } })
      .where(
        and(
          eq(replyScenarioVoices.propertyId, f.property),
          eq(replyScenarioVoices.scenario, 'stars_1_2'),
        ),
      )
    await expect(
      f.acceptOn(omitted.base, omitted.requestKey, omitted.p),
    ).rejects.toMatchObject(rejected)

    const entry = LOCAL_REPLY_CATALOGUE.ratingBodies.find(
      (body) => body.id === 'rating.thanks-for-rating',
    )!
    const reviewed = entry.text
    const wording = await readyPreview(3, 'bg-Cyrl')
    expect(wording.p.text).toBe('Благодарим за оценката Ви.')
    try {
      // The mocked catalogue is a plain copy; restore it before any other case.
      Object.assign(entry, {
        text: {
          ...reviewed,
          'bg-Cyrl': { ...reviewed['bg-Cyrl']!, text: 'Благодарим Ви за оценката.' },
        },
      })
      await expect(
        f.acceptOn(wording.base, wording.requestKey, wording.p),
      ).rejects.toMatchObject(rejected)
      const renewed = await f.previewOn(wording.base, 'bg-Cyrl')
      if (renewed.p.status !== 'local_preview') throw Error('no renewed preview')
      expect(renewed.p.text).toBe('Благодарим Ви за оценката.')
      const saved = await f.acceptOn(wording.base, renewed.requestKey, renewed.p)
      expect(saved).toMatchObject({ reply: { text: 'Благодарим Ви за оценката.' } })
    } finally {
      Object.assign(entry, { text: reviewed })
    }
    expect(await f.orders()).toHaveLength(1)
    await expectNoProvider()
  })

  it('asks for a language instead of guessing one from a rating alone', async () => {
    const base = await f.seedRating(5, 'Ana López')
    for (const target of [
      { kind: 'review_language' },
      { kind: 'property_default' },
    ] as const) {
      const p = await f.a.localPreview(
        {
          ...base,
          expectedReply: null,
          target,
          requestKey: randomUUID(),
          preparation: 'explicit',
        },
        f.ctx,
      )
      expect(p).toMatchObject({ status: 'unavailable', reason: 'choose_language' })
    }
    expect(await f.savedText(base)).toBeUndefined()
    await expectNoProvider()
  })
})
