import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { properties } from '#/shared/db/schema'
import { replies, reviews } from '#/shared/db/schema/review.schema'
import { reviewSourceContents as contents } from '#/shared/db/schema/review-source-content.schema'
import {
  organizationReplyVoices,
  propertyReplyVoices,
} from '#/shared/db/schema/reply-library.schema'
import {
  replyScenarioVoices,
  replyVoiceDetails,
} from '#/shared/db/schema/reply-scenario-voice.schema'
import { reviewId } from '#/shared/domain/ids'
import type { ScenarioSettings } from '#/shared/reply-library/scenario-settings'
import { setup } from './draft-delivery.test-fixtures'

/**
 * Rating-only replies on the reviewed local route. Every expected line below is
 * written out by hand from the approved wording, never computed by the code
 * under test. The shared setup flips the catalogue's provisional copy to
 * approved, standing in for the owner's completed review.
 */
export const LANGUAGES = ['en-Latn', 'es-Latn', 'bg-Cyrl'] as const
export type Lang = (typeof LANGUAGES)[number]
export type Mode = 'grouped' | 'split'
export type Stars = 1 | 2 | 3 | 4 | 5
export const STARS: readonly Stars[] = [1, 2, 3, 4, 5]
type Opening = 'acknowledgement' | 'thanks' | 'regret'
type Greeting = 'dear' | 'hi'

const PROPERTY = 'Juniper House'
const CONTACT = 'frontdesk@example.com'

/** Neutral register only: the conversational bodies never fit these settings. */
type Wording = Readonly<{
  reviewer: string
  greeting: Record<Greeting, string>
  bodies: Readonly<Record<Opening, Readonly<Partial<Record<Stars, readonly string[]>>>>>
  invitation: string
  closings: Readonly<{ low: readonly string[]; high: readonly string[] }>
  thanks: RegExp
  signOff: Readonly<{ negative: readonly string[]; positive: readonly string[] }>
  team: string
  signer: string
  /** Seeded in the property voice and never allowed in a rating reply. */
  seeded: Readonly<{ closing: string; contact: string; forbidden: readonly string[] }>
}>

const EN_RATING = [
  'Thank you for your rating.',
  'We appreciate you taking a moment to rate us.',
]
const ES_RATING = [
  'Gracias por su calificación.',
  'Agradecemos que haya dedicado un momento a calificarnos.',
]
const BG_RATING = [
  'Благодарим за оценката Ви.',
  'Благодарим Ви, че отделихте време да ни оцените.',
]
const all3 = (lines: readonly string[]) => ({ 1: lines, 2: lines, 3: lines })

export const WORDING: Readonly<Record<Lang, Wording>> = {
  'en-Latn': {
    reviewer: 'Ana López',
    greeting: { dear: 'Dear Ana,', hi: 'Hi Ana,' },
    bodies: {
      acknowledgement: {
        ...all3(EN_RATING),
        4: [
          ...EN_RATING,
          "Four stars is lovely to see, and we're grateful you took a moment to rate us.",
        ],
        5: [
          ...EN_RATING,
          'Your five-star rating means a lot to our team.',
          'Five stars made our day. Thank you for taking a moment to rate us.',
        ],
      },
      thanks: {
        4: [...EN_RATING, 'We appreciate the four stars and your support.'],
        5: [
          ...EN_RATING,
          'Thank you for the five-star rating.',
          'We really appreciate the five stars and your support.',
          'Thank you for rating us so highly.',
        ],
      },
      regret: {
        1: ['We are sorry to see a one-star rating.'],
        2: ['We are sorry to see a two-star rating.'],
      },
    },
    invitation: `If you’d like to share more, you can reach us at ${CONTACT}.`,
    closings: {
      low: ['Thank you for your time.'],
      high: ['Thank you for your time.', 'We appreciate your support.'],
    },
    thanks: /thank you|appreciate|grateful/iu,
    // Account negative and property positive lists: unreviewed words drop out.
    signOff: {
      negative: ['Best regards,', 'Sincerely,'],
      positive: ['All the best,', 'Warm regards,'],
    },
    team: `${PROPERTY} Management`,
    signer: 'Maya, General Manager',
    seeded: {
      closing: 'We look forward to your next {visit_word}.',
      contact: 'Please contact us at {contact} so we can look into this.',
      forbidden: ['stay', 'look into', 'look forward', 'See you', 'Hope to see'],
    },
  },
  'es-Latn': {
    reviewer: 'Ana López',
    greeting: { dear: 'Hola Ana,', hi: 'Hola Ana,' },
    bodies: {
      acknowledgement: {
        ...all3(ES_RATING),
        4: [
          ...ES_RATING,
          'Nos da gusto ver las cuatro estrellas. Gracias por dedicar un momento a calificarnos.',
        ],
        5: [
          ...ES_RATING,
          'Su calificación de cinco estrellas significa mucho para nuestro equipo.',
          'Las cinco estrellas nos alegraron el día. Gracias por dedicar un momento a calificarnos.',
        ],
      },
      thanks: {
        4: [...ES_RATING, 'Agradecemos las cuatro estrellas y su apoyo.'],
        5: [
          ...ES_RATING,
          'Gracias por la calificación de cinco estrellas.',
          'Agradecemos mucho las cinco estrellas y su apoyo.',
          'Gracias por otorgarnos una calificación tan alta.',
        ],
      },
      regret: {
        1: ['Lamentamos ver una calificación de una estrella.'],
        2: ['Lamentamos ver una calificación de dos estrellas.'],
      },
    },
    invitation: `Si desea contarnos más, puede escribirnos a ${CONTACT}.`,
    closings: {
      low: ['Gracias por su tiempo.'],
      high: ['Gracias por su tiempo.', 'Agradecemos su apoyo.'],
    },
    thanks: /gracias|agradecemos/iu,
    signOff: {
      negative: ['Un cordial saludo,', 'Atentamente,'],
      positive: ['Un saludo afectuoso,', 'Saludos cordiales,'],
    },
    team: `Gerencia de ${PROPERTY}`,
    signer: 'Maya, directora general',
    seeded: {
      closing: 'Esperamos su próxima {visit_word}.',
      contact: 'Escríbanos a {contact} para que podamos revisarlo.',
      forbidden: ['estadía', 'revisarlo', 'próxima', 'Hasta'],
    },
  },
  'bg-Cyrl': {
    reviewer: 'Мария Петрова',
    greeting: { dear: 'Здравейте, Мария,', hi: 'Здравейте, Мария,' },
    bodies: {
      acknowledgement: {
        ...all3(BG_RATING),
        4: [
          ...BG_RATING,
          'Радваме се на четирите звезди и Ви благодарим, че отделихте време да ни оцените.',
        ],
        5: [
          ...BG_RATING,
          'Оценката Ви с пет звезди означава много за нашия екип.',
          'Петте звезди ни зарадваха. Благодарим Ви, че отделихте време да ни оцените.',
        ],
      },
      thanks: {
        4: [...BG_RATING, 'Благодарим Ви за четирите звезди и за подкрепата.'],
        5: [
          ...BG_RATING,
          'Благодарим Ви за петте звезди.',
          'Много ценим петте звезди и подкрепата Ви.',
          'Благодарим Ви, че ни оценихте толкова високо.',
        ],
      },
      regret: {
        1: ['Съжаляваме за оценката с една звезда.'],
        2: ['Съжаляваме за оценката с две звезди.'],
      },
    },
    invitation: `Ако желаете да споделите повече, пишете ни на ${CONTACT}.`,
    closings: {
      low: ['Благодарим Ви за отделеното време.'],
      high: ['Благодарим Ви за отделеното време.', 'Благодарим Ви за подкрепата.'],
    },
    thanks: /благодарим|ценим/iu,
    // No custom list: the built-in reviewed sign-offs are inherited.
    signOff: {
      negative: ['С уважение,', 'Поздрави,'],
      positive: ['Поздрави,', 'Сърдечни поздрави,', 'С благодарност,'],
    },
    team: `Ръководството на ${PROPERTY}`,
    signer: 'Мая, управител',
    seeded: {
      closing: 'Очакваме следващия Ви {visit_word}.',
      contact: 'Пишете ни на {contact}, за да проверим случая.',
      forbidden: ['престой', 'проверим', 'Очакваме', 'До скоро', 'До нови'],
    },
  },
}

/** The choices each mode should resolve to, stated independently of the resolver. */
type Effective = Readonly<{
  greeting: Greeting | null
  contact: boolean
  closing: boolean
  signer: 'team' | 'directory' | null
  opening: Opening
}>
const GROUPED: Readonly<Record<Stars, Effective>> = {
  1: {
    greeting: 'dear',
    contact: true,
    closing: true,
    signer: 'team',
    opening: 'acknowledgement',
  },
  2: {
    greeting: 'dear',
    contact: true,
    closing: true,
    signer: 'team',
    opening: 'acknowledgement',
  },
  3: {
    greeting: null,
    contact: false,
    closing: false,
    signer: null,
    opening: 'acknowledgement',
  },
  4: {
    greeting: 'hi',
    contact: false,
    closing: true,
    signer: 'directory',
    opening: 'thanks',
  },
  5: {
    greeting: 'hi',
    contact: false,
    closing: true,
    signer: 'directory',
    opening: 'thanks',
  },
}
function effective(mode: Mode, stars: Stars, lang: Lang): Effective {
  const group = GROUPED[stars]
  if (mode === 'grouped' || stars === 3) return group
  if (stars === 1) return { ...group, greeting: null, signer: null }
  if (stars === 2) return { ...group, opening: 'regret' }
  if (stars === 4)
    return { ...group, contact: true, closing: false, opening: 'acknowledgement' }
  return {
    ...group,
    greeting: lang === 'en-Latn' ? 'dear' : 'hi',
    opening: 'acknowledgement',
  }
}

export type Expected = Readonly<{ body: string; text: string }>
const cycle = <T>(values: readonly T[], turn: number) => values[turn % values.length]!

/** Every reviewed variant the effective choices allow, in rotation order. */
export function variantCount(mode: Mode, stars: Stars, lang: Lang) {
  const e = effective(mode, stars, lang)
  const w = WORDING[lang]
  return Math.max(
    w.bodies[e.opening][stars]!.length,
    e.closing ? (stars >= 4 ? w.closings.high : w.closings.low).length : 1,
    e.signer ? (stars >= 4 ? w.signOff.positive : w.signOff.negative).length : 1,
  )
}

/** The complete reply for one accepted turn of a fresh rotation. A closing that
 * repeats the body's thanks is left out; the whole reply is one paragraph list. */
export function expectedReply(
  mode: Mode,
  stars: Stars,
  lang: Lang,
  turn: number,
): Expected {
  const e = effective(mode, stars, lang)
  const w = WORDING[lang]
  const body = cycle(w.bodies[e.opening][stars]!, turn)
  const closingLine = e.closing
    ? cycle(stars >= 4 ? w.closings.high : w.closings.low, turn)
    : null
  const closing =
    closingLine && !(w.thanks.test(body) && w.thanks.test(closingLine))
      ? closingLine
      : null
  const signOff = cycle(stars >= 4 ? w.signOff.positive : w.signOff.negative, turn)
  const signer = e.signer === 'team' ? w.team : e.signer ? w.signer : null
  const text = [
    e.greeting ? w.greeting[e.greeting] : null,
    body,
    e.contact ? w.invitation : null,
    closing,
    signer ? `${signOff}\n${signer}` : null,
  ]
    .filter((line) => line !== null)
    .join('\n\n')
  return { body, text }
}

const use = <T>(value: T) => ({ action: 'use', value }) as const
const omit = { action: 'omit' } as const
type Row = Readonly<{
  scenario: typeof replyScenarioVoices.$inferInsert.scenario
  language: typeof replyScenarioVoices.$inferInsert.language
  settings: ScenarioSettings
  contact?: true
  signer?: true
}>
/** Group rows apply to both modes; single-star rows only once a group is split. */
const ROWS: readonly Row[] = [
  {
    scenario: 'stars_1_2',
    language: 'all',
    settings: { variety: true, closing: use('neutral'), greeting: use('dear') },
    contact: true,
  },
  {
    scenario: 'stars_3',
    language: 'all',
    settings: {
      variety: true,
      greeting: omit,
      contact: omit,
      closing: omit,
      signature: omit,
    },
  },
  {
    scenario: 'stars_4_5',
    language: 'all',
    settings: { variety: true, closing: use('neutral') },
    signer: true,
  },
  { scenario: 'star_1', language: 'all', settings: { greeting: omit, signature: omit } },
  { scenario: 'star_2', language: 'all', settings: { opening: 'regret' } },
  {
    scenario: 'star_4',
    language: 'all',
    settings: { opening: 'acknowledgement', closing: omit },
    contact: true,
  },
  { scenario: 'star_5', language: 'all', settings: { opening: 'acknowledgement' } },
  { scenario: 'star_5', language: 'en-Latn', settings: { greeting: use('dear') } },
]

/** Unsafe custom closings and contact sentences, with `{visit_word}` set to stay.
 * A rating reply must never borrow either, whatever the template check says. */
function seededLocalized() {
  return Object.fromEntries(
    LANGUAGES.map((lang) => {
      const { seeded } = WORDING[lang]
      const closings = [seeded.closing]
      return [
        lang,
        {
          closings: {
            negative: closings,
            threeStar: closings,
            positiveRatingOnly: closings,
            positiveText: closings,
          },
          contactSentences: [seeded.contact],
          ...(lang === 'en-Latn'
            ? {
                signOffWords: {
                  positive: ['See you again soon,', 'All the best,', 'Warm regards,'],
                },
              }
            : lang === 'es-Latn'
              ? {
                  signOffWords: {
                    positive: [
                      '¡Hasta la próxima!',
                      'Un saludo afectuoso,',
                      'Saludos cordiales,',
                    ],
                  },
                }
              : {}),
        },
      ]
    }),
  )
}
const ACCOUNT_LOCALIZED = {
  'en-Latn': {
    signOffWords: { negative: ['Best regards,', 'Sincerely,', 'Hope to see you again,'] },
  },
  'es-Latn': {
    signOffWords: { negative: ['Un cordial saludo,', 'Atentamente,', '¡Hasta pronto!'] },
  },
}

export async function ratingSetup() {
  const f = await setup()
  try {
    const { db, org, property, actor, clock } = f
    await db.update(properties).set({ name: PROPERTY }).where(eq(properties.id, property))
    const at = clock()
    await db.insert(organizationReplyVoices).values({
      organizationId: org,
      updatedBy: actor,
      localized: ACCOUNT_LOCALIZED,
    })
    await db.insert(propertyReplyVoices).values({
      organizationId: org,
      propertyId: property,
      updatedBy: actor,
      overriddenFields: ['visitWordKey'],
      visitWordKey: 'stay',
      localized: seededLocalized(),
    })
    const contactId = randomUUID()
    const signerId = randomUUID()
    const detail = {
      organizationId: org,
      propertyId: property,
      confirmedBy: actor,
      confirmedAt: at,
    }
    await db.insert(replyVoiceDetails).values([
      {
        ...detail,
        id: contactId,
        kind: 'contact',
        label: 'Front desk',
        forms: { all: CONTACT },
      },
      {
        ...detail,
        id: signerId,
        kind: 'signer',
        label: 'Manager',
        forms: {
          all: { name: 'Maya', title: 'General Manager' },
          'bg-Cyrl': { name: 'Мая', title: 'управител' },
          'es-Latn': { name: 'Maya', title: 'directora general' },
        },
      },
    ])
    await db.insert(replyScenarioVoices).values(
      ROWS.map((row) => ({
        organizationId: org,
        propertyId: property,
        scenario: row.scenario,
        language: row.language,
        topic: 'base' as const,
        settings: row.settings,
        contactId: row.contact ? contactId : null,
        signerId: row.signer ? signerId : null,
      })),
    )
    const split = (on: boolean) =>
      db
        .update(propertyReplyVoices)
        .set({ splitLow: on, splitHigh: on })
        .where(eq(propertyReplyVoices.propertyId, property))

    /** A fresh rating-only review: no original, no translation. */
    const seedRating = async (stars: Stars, reviewer: string) => {
      const id = reviewId(randomUUID())
      await db.insert(reviews).values({
        id,
        organizationId: org,
        propertyId: property,
        platform: 'google',
        firstFetchedAt: at,
        sourceEpoch: 1,
        sourceRevision: 1,
        analysisSequence: 0,
      })
      await db.insert(contents).values({
        reviewId: id,
        organizationId: org,
        propertyId: property,
        platform: 'google',
        externalId: `reviewed-rating-${id}`,
        externalLocationId: 'locations/reviewed-rating',
        rating: stars,
        reviewedAt: at,
        firstFetchedAt: at,
        lastFetchedAt: at,
        contentExpiresAt: new Date(at.getTime() + 30 * 24 * 60 * 60_000),
        sourceEpoch: 1,
        sourceRevision: 1,
        aiSourceByteLength: 20,
        aiSourceDigest: 'e'.repeat(64),
      })
      // The reply input version rotates on update only.
      const [row] = await db
        .update(contents)
        .set({ reviewerName: reviewer })
        .where(eq(contents.reviewId, id))
        .returning()
      return {
        reviewId: id,
        propertyId: property,
        replyInputVersion: row!.replyInputVersion!,
      }
    }
    type Base = Awaited<ReturnType<typeof seedRating>>

    /** Preview on replica A, as an explicit manager action in a chosen language. */
    const previewOn = async (base: Base, tag: Lang) => {
      const requestKey = randomUUID()
      const p = await f.a.localPreview(
        {
          ...base,
          expectedReply: null,
          target: { kind: 'explicit', tag },
          requestKey,
          preparation: 'explicit',
        },
        f.ctx,
      )
      return { p, requestKey }
    }
    /** Accept on replica B with exactly the signed words. */
    const acceptOn = (
      base: Base,
      requestKey: string,
      preview: { text: string; credential: string },
    ) =>
      f.b.command(
        {
          ...base,
          expectedReply: null,
          requestKey,
          kind: 'accept_local',
          text: preview.text,
          credential: preview.credential,
        },
        f.ctx,
      )
    const savedText = async (base: Base) => {
      const [row] = await db
        .select({ text: replies.text, origin: replies.originKind })
        .from(replies)
        .where(eq(replies.reviewId, base.reviewId))
      return row
    }
    return {
      ...f,
      contactId,
      signerId,
      split,
      seedRating,
      previewOn,
      acceptOn,
      savedText,
    }
  } catch (error) {
    await f.rollBack()
    throw error
  }
}
export type RatingCase = Awaited<ReturnType<typeof ratingSetup>>
