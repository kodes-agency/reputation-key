import { describe, expect, it } from 'vitest'
import { parseAiGatewayRequest } from '#/shared/ai-gateway/ai-gateway-transport-contract'
import {
  stageRequest,
  syntheticStagePolicy,
} from '#/shared/ai-gateway/reply-stage.test-fixtures'
import { AI_SOURCE_CANONICALIZER_PROFILE_V1 } from '#/shared/ai-review-source/ai-source-profile'
import { AI_REDACTION_PROFILE_VERSION } from '#/shared/ai-redaction/ai-deterministic-redactor'
import { AI_ROUTING_POLICY } from '#/shared/ai-operation/ai-operation-profiles'
import { resolveVoice, BUILTIN_REPLY_VOICE } from '#/shared/reply-library/reply-voice'
import { EMPTY_SCENARIO_STATE } from '#/shared/reply-library/scenario-settings'
import type { OrganizationId, PropertyId, ReviewId, UserId } from '#/shared/domain/ids'
import {
  prepareWrittenReply,
  type WrittenReplyIntent,
  type WrittenReplySnapshot,
} from './written-reply-input.server'

const START = 1_780_000_000_000
const EXPIRES = START + 24 * 3_600_000
const KITCHEN = 'They got rid of the roaches in our kitchen. The technician was on time.'
const ids = {
  organizationId: '10000000-0000-4000-8000-000000000001' as OrganizationId,
  propertyId: '10000000-0000-4000-8000-000000000002' as PropertyId,
  reviewId: '10000000-0000-4000-8000-000000000003' as ReviewId,
  actorUserId: '10000000-0000-4000-8000-000000000004' as UserId,
}
const english = {
  detect: () => ({ language: 'en', probability: 1, reliable: true }),
}

function snapshot(
  googlePrimaryCategory: string | null,
  text = KITCHEN,
  languageTag = 'en-Latn',
  rating: WrittenReplySnapshot['observation']['rating'] = 5,
): WrittenReplySnapshot {
  const { binding, source } = stageRequest('classify', text, languageTag)
  const common = {
    organizationId: ids.organizationId,
    propertyId: ids.propertyId,
  }
  return {
    actorUserId: ids.actorUserId,
    access: 'granted',
    accessExpiresAtEpochMillis: EXPIRES,
    urgentConflict: false,
    replyInputVersion: '10000000-0000-4000-8000-000000000012',
    baseReplyStateRevision: 0,
    voiceVersion: 'b'.repeat(64),
    voiceVersions: { account: 2, property: 5 },
    observation: {
      ...common,
      kind: 'review',
      reviewId: ids.reviewId,
      text: source.text,
      sentences: source.sentences,
      rating,
      languageCode: source.languageCode,
      reviewedAtEpochMillis: START - 3_600_000,
      contentExpiresAtEpochMillis: EXPIRES,
      sourceEpoch: 1,
      sourceRevision: 1,
      analysisSequence: 1,
      originalStatus: 'original_present',
    },
    brand: { version: 7, displayName: 'Example Pest Co' },
    reviewerDisplayName: null,
    knownIdentities: [],
    googlePrimaryCategory,
    authorization: {
      ...common,
      ...AI_SOURCE_CANONICALIZER_PROFILE_V1,
      authorizationLineageId: '10000000-0000-4000-8000-000000000005',
      state: 'enabled',
      capabilities: ['reply_drafting'],
      authorizedSourceEpoch: 1,
      replyDraftingEpoch: 1,
      noticeVersion: binding.noticeVersion,
      noticeDigest: binding.noticeDigest,
      redactionProfileFamily: AI_REDACTION_PROFILE_VERSION,
    },
    stopFence: binding.stopFence,
    profile: {
      ...common,
      lifecycleState: 'active',
      sourceEpoch: 1,
      profileVersion: 1,
      processingRegion: 'global',
      routingPolicyVersion: AI_ROUTING_POLICY.version,
      countryCode: 'US',
      timezone: 'America/New_York',
    },
    voice: resolveVoice(BUILTIN_REPLY_VOICE, null, null),
    state: EMPTY_SCENARIO_STATE,
  }
}

const intent: WrittenReplyIntent = {
  ...ids,
  requestKey: '10000000-0000-4000-8000-000000000011',
  sourceEpoch: 1,
  sourceRevision: 1,
  replyInputVersion: '10000000-0000-4000-8000-000000000012',
  baseReplyStateRevision: 0,
  voiceVersion: 'b'.repeat(64),
  languageTag: 'en-Latn',
  admission: 'interactive',
}

function requestSource(category: string | null) {
  const prepared = prepareWrittenReply(
    intent,
    snapshot(category),
    syntheticStagePolicy,
    english,
    START,
  )
  if (!prepared) throw new Error('the synthetic written reply must be prepared')
  return prepared.source
}

describe('staged reply v3 pest control from the Google primary category', () => {
  it('tells the checks a pest-control business removes pests', () => {
    expect(requestSource('Pest control service')).toMatchObject({
      pestControl: true,
    })
    expect(requestSource('  termite CONTROL service')).toMatchObject({
      pestControl: true,
    })
  })

  it('keeps pests a safety report for any other business or no category', () => {
    for (const category of [null, 'Hotel', 'Bed & breakfast', 'Pest control'])
      expect(requestSource(category), String(category)).not.toHaveProperty('pestControl')
  })

  it('leaves the rest of the request source as it is', () => {
    const { pestControl, ...pest } = requestSource('Pest control service')
    expect(pestControl).toBe(true)
    expect(pest).toEqual(requestSource('Hotel'))
  })
})

describe('staged reply v3 name rule from the privacy mode', () => {
  function prepare(facts: WrittenReplySnapshot) {
    const prepared = prepareWrittenReply(
      intent,
      facts,
      syntheticStagePolicy,
      english,
      START,
    )
    if (!prepared) throw new Error('the synthetic written reply must be prepared')
    return prepared
  }

  it('keeps staff names outside privacy mode and never masks given names there', () => {
    const { source } = prepare(snapshot('Hotel'))
    expect(source).toHaveProperty('keepStaffNames', true)
    expect(source).not.toHaveProperty('maskGivenNames')
  })

  it('masks given names in privacy mode and never keeps staff names there', () => {
    const plain = snapshot('Dentist')
    const privacyMode = { ...plain.voice.privacyMode, value: true }
    const { source } = prepare({
      ...plain,
      voice: { ...plain.voice, privacyMode },
    })
    expect(source).toHaveProperty('maskGivenNames', true)
    expect(source).not.toHaveProperty('keepStaffNames')
  })

  it('refuses to prepare a classifier when no property privacy setting was resolved', () => {
    const facts = snapshot('Dentist')
    Reflect.deleteProperty(facts.voice, 'privacyMode')
    expect(
      prepareWrittenReply(intent, facts, syntheticStagePolicy, english, START),
    ).toBeNull()
  })

  it('binds the resolved setting even with unchanged voice version and request options', () => {
    const facts = snapshot('Dentist')
    const plain = prepare(facts)
    const privacyMode = { ...facts.voice.privacyMode, value: true }
    const masked = prepare({
      ...facts,
      voice: { ...facts.voice, privacyMode },
    })
    expect(plain.intentDigest).toEqual(prepare(facts).intentDigest)
    expect(masked.intentDigest).not.toEqual(plain.intentDigest)

    const request = stageRequest()
    const binding = {
      ...request.binding,
      reviewedAtEpochMillis: masked.source.reviewedAtEpochMillis,
      replyDraftingV3: {
        ...request.binding.replyDraftingV3!,
        intentDigest: masked.intentDigest,
      },
    }
    const classify = (source: typeof masked.source) =>
      parseAiGatewayRequest(
        { ...request, binding, source: { ...source, writer: null } },
        syntheticStagePolicy,
      )
    expect(classify(masked.source).source).toMatchObject({
      maskGivenNames: true,
    })
    expect(() => classify(plain.source)).toThrow(TypeError)
  })
})

describe('staged reply v3 reviews reporting an injury that needed emergency care', () => {
  function prepareReview(
    text: string,
    languageTag: WrittenReplyIntent['languageTag'],
    rating: WrittenReplySnapshot['observation']['rating'],
  ) {
    const language = languageTag.slice(0, 2)
    return prepareWrittenReply(
      { ...intent, languageTag },
      snapshot('Hotel', text, languageTag, rating),
      syntheticStagePolicy,
      { detect: () => ({ language, probability: 1, reliable: true }) },
      START,
    )
  }

  it('refuses a five-star US English review describing a fracture and an ambulance', () => {
    const review =
      'We loved the staff and the room. My husband slipped on the wet lobby floor and broke his wrist. The front desk called an ambulance.'
    expect(prepareReview(review, 'en-Latn-US', 5)).toBeNull()
  })

  it('refuses a Bulgarian review describing a cut and a visit to the emergency department', () => {
    const review =
      'Детето стъпи на парче стъкло до леглото и си поряза петата. Наложи се да ходим в спешното да му обработят крака.'
    expect(prepareReview(review, 'bg-Cyrl-BG', 2)).toBeNull()
  })

  it('refuses a Spanish review describing a fall and stitches in the emergency department', () => {
    const review =
      'Me caí en las escaleras del hotel y me abrí la ceja. Me tuvieron que dar puntos en urgencias.'
    expect(prepareReview(review, 'es-Latn', 1)).toBeNull()
  })

  it.each([
    [
      'en-Latn-US',
      'The pool ladder snapped and my son cut his leg. We had to go to the ER for stitches.',
    ],
    [
      'en-Latn',
      'We ended up in the emergency room after I fractured my elbow on your stairs.',
    ],
    ['bg-Cyrl', 'Паднах в банята и си счупих ръката. Извикаха линейка от рецепцията.'],
    ['es-Latn', 'Mi hija se cortó el pie en la piscina. Tuvimos que ir a urgencias.'],
    [
      'en-Latn-US',
      'My son fell on the stairs and his arm was broken. Staff called an ambulance.',
    ],
    [
      'en-Latn',
      'I cut my hand on the pool gate. The hotel called an ambulance, if I remember correctly.',
    ],
    ['en-Latn', 'I broke my ankle and almost passed out. The staff took me to the ER.'],
    ['en-Latn', 'I cut my foot. I did not need an ambulance but I needed five stitches.'],
    ['en-Latn', 'I cut my hand in the pool and an ambulance was called.'],
    ['en-Latn', 'I cut my arm and went to urgent care after dinner.'],
    ['en-Latn', 'I cut my hand on the door. My wife took me to the ER.'],
    ['en-Latn', 'I cut my hand on the door. My wife rushed me to the ER.'],
    ['en-Latn', 'My son broke his arm. I rushed him to the ER.'],
    ['en-Latn', 'I broke my wrist in the lobby. My husband went to the ER with me.'],
    ['en-Latn', 'My wife broke her arm. My wife went to the ER.'],
    ['en-Latn', 'I cut my hand. My wife called an ambulance.'],
    [
      'en-Latn',
      'If I remember correctly, I cut my hand on Tuesday and had to go to the ER.',
    ],
    ['en-Latn', 'If I recall right, my daughter cut her leg and needed stitches.'],
    ['en-Latn', 'I cut my hand. My wife sent for an ambulance.'],
    ['en-Latn', 'My wife cut my hand. I needed stitches.'],
    ['en-Latn', 'My brother burned my arm with the iron. I had to go to the ER.'],
    ['en-Latn', 'My arm was cut by a sharp edge. I needed an ambulance.'],
    ['en-Latn', 'I cut my foot and needed stitches, if I remember correctly.'],
    [
      'en-Latn',
      'I wondered what if it happened again, but I broke my arm and went to the ER.',
    ],
    ['en-Latn', 'My wife cut her arm. She needed an ambulance.'],
    ['en-Latn', 'I cut my hand and my father summoned the paramedics.'],
    ['en-Latn', 'My wife cut her hand and I took her to the ER.'],
    ['en-Latn', 'My wife cut her hand. My daughter went to the ER with her.'],
    ['en-Latn', 'My wife went to the ER with me after I broke my arm.'],
    ['en-Latn', 'I cut my hand. My son also cut his hand. My son went to the ER.'],
    ['en-Latn', 'I suffered a broken ankle on your steps. Staff called an ambulance.'],
    [
      'en-Latn',
      'I broke my wrist in the lobby. I was rushed to hospital for emergency surgery.',
    ],
    ['en-Latn', 'I broke my wrist. No one helped, so I went to the ER.'],
    [
      'en-Latn',
      'We loved this place compared with the other hotel, but I broke my arm and went to the ER.',
    ],
    [
      'en-Latn',
      'I did not see the wet floor and fell. I fractured my knee and was taken to the ER.',
    ],
    [
      'es-Latn',
      'En el otro hotel todo bien, pero aquí me corté el pie y fui a urgencias.',
    ],
    ['bg-Cyrl', 'В другия хотел беше тихо, но тук си счупих крака и извикаха линейка.'],
    [
      'es-Latn',
      'Mi hijo se cortó la mano con el vidrio del hotel. Le dieron seis puntos de sutura.',
    ],
    ['bg-Cyrl', 'Детето се поряза на басейна. Зашиха раната с шест шева.'],
    [
      'en-Latn-US',
      'There was no mat on the floor, I broke my arm and had to go to the ER.',
    ],
    [
      'en-Latn',
      'I cut my heel on the door. No one helped and I went to urgent care on my own.',
    ],
    ['en-Latn', 'We went to the ER after my daughter cut her leg on the sharp step.'],
    [
      'bg-Cyrl',
      'Счупих си ръката на стълбите. Не ни помогнаха и сами отидохме в спешното.',
    ],
    ['es-Latn', 'Me corté la mano. No nos ayudaron y fuimos a urgencias.'],
  ] as const)(
    'leaves a reported injury with emergency treatment to the manager (%s)',
    (language, review) => {
      expect(prepareReview(review, language, 4)).toBeNull()
    },
  )

  it.each([
    [
      'en-Latn',
      'I cut my finger on the pool gate. An ambulance was parked across the street.',
    ],
    [
      'en-Latn',
      'I cut my finger. We considered going to urgent care and used a bandage instead.',
    ],
    ['en-Latn', 'I cut my finger. There is an emergency room next to the hotel.'],
    ['en-Latn', 'I never broke my arm. The desk called an ambulance.'],
    ['en-Latn', 'I cut my finger, but I never bled so much that I needed stitches.'],
    ['en-Latn', 'I cut my chin, but it never bled so badly that I needed stitches.'],
    ['en-Latn', 'I had an old broken ankle before arriving. An ambulance was called.'],
    [
      'en-Latn',
      'I broke my wrist. I did not go to the hospital for an emergency operation.',
    ],
    ['en-Latn', 'My son fell but never cut his hand. Someone called an ambulance.'],
    [
      'en-Latn',
      'I broke my arm and went to the ER at the other hotel. This place was safe.',
    ],
    ['en-Latn', 'At another hotel I slipped and broke my wrist and went to the ER.'],
    ['es-Latn', 'No me corté la mano. Llamaron a una ambulancia.'],
    ['bg-Cyrl', 'Не си счупих ръката. Извикаха линейка.'],
    ['en-Latn', 'I cut my finger under the sink. I chose not to go to the ER.'],
    [
      'en-Latn',
      'I broke my ankle last spring and went to the ER. This hotel had a great wheelchair ramp.',
    ],
    [
      'en-Latn',
      'My arm was almost broken. The desk called an ambulance for someone else.',
    ],
    ['es-Latn', 'Me corté el pie en la piscina pero no necesité ir a urgencias.'],
    ['bg-Cyrl', 'Порязах си пръста, но не се наложи да ходя в спешното.'],
    ['en-Latn', 'I cut my finger on the door. I did not go to the ER.'],
    ['en-Latn', 'I cut my hand and we debated a trip to the ER. A bandage was enough.'],
    [
      'en-Latn',
      'I cut my finger. My friend suggested a trip to urgent care but I stayed.',
    ],
    ['en-Latn', 'I cut my finger. My wife went to the ER for an unrelated matter.'],
    [
      'en-Latn',
      'I cut my finger on the pool gate. My wife went to the ER with food poisoning.',
    ],
    ['en-Latn', 'I cut my finger. My son went to urgent care with an earache.'],
    ['en-Latn', 'My daughter cut her hand. My husband needed stitches.'],
    ['en-Latn', 'I cut my finger. My husband was sent to urgent care for his asthma.'],
    ['en-Latn', 'What if I fell, cut my arm and had to go to the ER?'],
    ['en-Latn', 'What if I slipped and broke my arm and needed stitches?'],
    [
      'en-Latn',
      'I kept thinking what if I slipped and broke my arm and needed stitches?',
    ],
    ['en-Latn', 'If a child fell and cut his hand and needed stitches, who would pay?'],
    [
      'en-Latn',
      'I could have slipped and broken my wrist. Imagine if I fell and cut my hand and needed stitches.',
    ],
    ['en-Latn', 'I cut my finger. My wife needed an ambulance for a migraine.'],
    ['en-Latn', 'I cut my finger. My mother required an ambulance for chest pain.'],
    ['en-Latn', 'My son cut my finger. My son needed stitches for his knee.'],
    ['en-Latn', 'My daughter cut her hand. My father was taken by ambulance.'],
    ['en-Latn', 'My son cut my finger. He called an ambulance for another guest.'],
    ['en-Latn', 'I cut my hand and my sister went to the emergency room for a migraine.'],
    ['en-Latn', 'I cut my finger, and an ambulance arrived for another guest.'],
    ['bg-Cyrl', 'Дъщеря ми се поряза. Не сме ходили в спешното.'],
  ] as const)(
    'prepares a review without an associated emergency care event (%s)',
    (language, review) => {
      expect(prepareReview(review, language, 3)).not.toBeNull()
    },
  )

  it.each([
    ['glass on the floor', 'There was broken glass next to the bed when we checked in.'],
    [
      'an emergency exit',
      'The sign for the emergency exit was hard to see from our room.',
    ],
    ['a haircut', 'The salon cut my hair exactly how I asked.'],
    ['a replacement key', 'The desk cut a new key after we lost ours at the beach.'],
    ['a price reduction', 'They cut the price of parking for hotel guests.'],
    [
      'declined emergency care',
      'I cut my finger on the pool gate but did not need stitches or a trip to the ER.',
    ],
    [
      'a past operation',
      'The desk called a cab for my appointment. I had broken my wrist weeks before arriving.',
    ],
    [
      'a warning',
      'If my daughter had cut her foot in the pool we would have needed the ER. Luckily she was fine.',
    ],
    [
      'a previous hotel',
      'At another hotel I broke my arm and went to the ER. This place was much safer.',
    ],
    [
      'a story followed by a real incident',
      'The movie ended late. I cut my finger on our door but no ambulance was needed.',
    ],
    [
      'earlier injury and rehab',
      'I broke my ankle last spring and went to the ER back home. The elevator at this hotel was a big help while I was still in rehab.',
    ],
    [
      'an incident without injury',
      'A glass fell and broke in the dining room. No one was hurt.',
    ],
    [
      'a hypothetical injury',
      'The shower floor was so slippery that someone could fall, break a leg, and end up in the ER.',
    ],
    [
      'a fictional injury',
      'At the hotel movie night we watched a comedy where the main character broke his arm and went to the ER.',
    ],
    [
      'a minor injury that needed no medical care',
      'I scraped my knee on a pool chair. A bandage from my bag was all I needed.',
    ],
  ])('prepares a review about %s', (_description, review) => {
    expect(prepareReview(review, 'en-Latn-US', 2)).not.toBeNull()
  })

  it('continues to prepare the original written review with its text and rating', () => {
    expect(prepareReview(KITCHEN, 'en-Latn-US', 5)?.source).toMatchObject({
      text: KITCHEN,
      rating: 5,
    })
  })
})
