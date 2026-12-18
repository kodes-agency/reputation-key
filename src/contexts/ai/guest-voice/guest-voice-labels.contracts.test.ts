import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { normalizeIssueThing } from '#/shared/analysis/property-issue-normalization'
import {
  REVIEW_TOPIC_LABELS_V3,
  REVIEW_TOPICS_V3,
  type ReviewTopicV3,
} from '#/shared/analysis/review-topic-taxonomy'
import {
  GUEST_VOICE_CAUSE_LABELS,
  GUEST_VOICE_NEUTRAL_FEEDBACK_LABEL,
  GUEST_VOICE_OBJECT_LABELS,
  GUEST_VOICE_OBJECT_LABELS_DIGEST,
  GUEST_VOICE_OTHER_DETAILS_LABEL,
  GUEST_VOICE_REASON_LABELS,
  automaticIssueName,
  causeLabel,
  distinguishLabels,
  isApprovedAutomaticLabel,
  objectLabel,
  type LabelEntry,
} from './guest-voice-labels.contracts'

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex')

const entry = (over: Partial<LabelEntry> & Pick<LabelEntry, 'key'>): LabelEntry => ({
  order: over.key,
  text: 'Room',
  topic: 'cleanliness',
  source: 'automatic',
  ...over,
})
const texts = (labels: ReadonlyMap<string, { text: string }>) =>
  Object.fromEntries([...labels].map(([key, label]) => [key, label.text]))

describe('the pinned object table', () => {
  it('matches the reviewed snapshot and its digest', () => {
    const pinned = Object.entries(GUEST_VOICE_OBJECT_LABELS).sort()
    expect(pinned).toHaveLength(355)
    expect(GUEST_VOICE_OBJECT_LABELS_DIGEST).toBe(
      '5bd2289b9de61bed5d795ad2587c47310d4e4cb634a33904044ade3b40115742',
    )
    expect(sha256(JSON.stringify(pinned))).toBe(GUEST_VOICE_OBJECT_LABELS_DIGEST)
    expect(sha256(JSON.stringify(Object.keys(GUEST_VOICE_OBJECT_LABELS).sort()))).toBe(
      '859a4b223b1cc03785498c841eef7057d28ccdc8d3f9fe7baa984b8e2363d38a',
    )
  })

  it('keys every entry by a canonical thing the normalizer still produces', () => {
    for (const key of Object.keys(GUEST_VOICE_OBJECT_LABELS)) {
      const [topic, thing] = key.split('/') as [ReviewTopicV3, string]
      expect(REVIEW_TOPICS_V3).toContain(topic)
      expect(normalizeIssueThing(topic, thing).canonicalThing).toBe(thing)
    }
  })

  it('returns literals for exact topic and key only', () => {
    expect(objectLabel('cleanliness', 'room')).toBe('room')
    expect(objectLabel('cleanliness', 'sheet')).toBe('sheets')
    expect(objectLabel('main_service', 'blow dry')).toBe('blow-dry')
    expect(objectLabel('cleanliness', null)).toBeNull()
    expect(objectLabel('cleanliness', 'mila')).toBeNull()
    expect(objectLabel('cleanliness', 'room mila')).toBeNull()
    expect(objectLabel('cleanliness', 'mila room')).toBeNull()
    expect(objectLabel('cleanliness', 'Room')).toBeNull()
    expect(objectLabel('cleanliness', 'chef')).toBeNull()
    expect(objectLabel('cleanliness', 'constructor')).toBeNull()
    expect(objectLabel('cleanliness', '__topic__')).toBeNull()
  })

  it('falls back to the fixed topic for an unknown object', () => {
    expect(automaticIssueName('cleanliness', 'room')).toBe('Room')
    expect(automaticIssueName('cleanliness', 'mila')).toBe('Cleanliness')
    expect(automaticIssueName('staff_service', null)).toBe('Staff and service')
    expect(automaticIssueName('safety', 'unsafe')).toBe('Safety')
  })

  it('agrees with the design control pairs', () => {
    const control = [
      ['cleanliness', 'positive', 'room', 'clean', 'room', 'clean'],
      ['cleanliness', 'positive', 'mila', 'mila', null, null],
      ['cleanliness', 'positive', 'mila room', 'mila clean', null, null],
      ['cleanliness', 'positive', 'room mila', 'clean mila', null, null],
      ['cleanliness', 'positive', 'room', 'dirty', 'room', null],
      ['cleanliness', 'positive', 'chef', 'helpful', null, null],
      ['staff_service', 'negative', 'assistant', 'health disclosure', 'assistant', null],
      ['staff_service', 'positive', null, 'helpful', null, 'helpful'],
      ['safety', 'negative', null, 'unsafe', null, null],
      ['cleanliness', 'negative', 'room', 'dusty', 'room', 'dusty'],
    ] as const
    for (const [topic, polarity, thing, cause, object, label] of control) {
      const sense = polarity === 'positive' ? 'praise' : 'complaint'
      expect(objectLabel(topic, normalizeIssueThing(topic, thing).canonicalThing)).toBe(
        object,
      )
      expect(causeLabel(topic, sense, cause)).toBe(label)
    }
  })
})

describe('cause literals', () => {
  it('pins 53 entries by topic and sense', () => {
    const all = Object.entries(GUEST_VOICE_CAUSE_LABELS).flatMap(([topic, senses]) =>
      Object.entries(senses).flatMap(([sense, labels]) =>
        labels.map((label) => [topic, sense, label]),
      ),
    )
    expect(all).toHaveLength(53)
    expect(sha256(JSON.stringify(all.sort()))).toBe(
      'fe7d5758307f21d6f4550b49d4115ec6c838c27693e6bf6b983ec09eb0ec251f',
    )
    expect(GUEST_VOICE_CAUSE_LABELS.safety).toBeUndefined()
  })

  it('matches the exact topic and sentiment after trimming and lower-casing', () => {
    expect(causeLabel('cleanliness', 'complaint', '  Dusty ')).toBe('dusty')
    expect(causeLabel('cleanliness', 'praise', 'dusty')).toBeNull()
    expect(causeLabel('facilities_equipment', 'complaint', 'dusty')).toBeNull()
    expect(causeLabel('cleanliness', 'complaint', 'dusty room')).toBeNull()
    expect(causeLabel('cleanliness', 'complaint', 'dust')).toBe('dust')
    expect(causeLabel('staff_service', 'praise', 'helpful mila')).toBeNull()
    expect(causeLabel('staff_service', 'praise', null)).toBeNull()
    expect(causeLabel('safety', 'complaint', 'unsafe')).toBeNull()
  })
})

describe('fixed labels', () => {
  it('names a reported reason and never an alleged cause', () => {
    expect(GUEST_VOICE_REASON_LABELS).toEqual({
      safety: 'Reported safety concern',
      health: 'Reported health concern',
      discrimination: 'Reported discrimination',
      legal_threat: 'Reported legal threat',
    })
    expect(GUEST_VOICE_OTHER_DETAILS_LABEL).toBe('Other details')
    expect(GUEST_VOICE_NEUTRAL_FEEDBACK_LABEL).toBe('Neutral feedback')
  })
})

describe('distinguishLabels', () => {
  it('leaves distinct labels alone', () => {
    expect(
      texts(
        distinguishLabels([
          entry({ key: 'a' }),
          entry({ key: 'b', text: 'Bathroom' }),
          entry({ key: 'c', text: 'Cleanliness' }),
        ]),
      ),
    ).toEqual({ a: 'Room', b: 'Bathroom', c: 'Cleanliness' })
  })

  it('adds the topic only when the collision spans topics', () => {
    expect(
      texts(
        distinguishLabels([
          entry({ key: 'a' }),
          entry({ key: 'b', topic: 'facilities_equipment' }),
        ]),
      ),
    ).toEqual({ a: 'Room (Cleanliness)', b: 'Room (Facilities and equipment)' })
  })

  it('numbers remaining ties in stable order across the complete set', () => {
    const set = [
      entry({ key: 'c', text: 'Cleanliness' }),
      entry({ key: 'a', text: 'Cleanliness' }),
      entry({ key: 'b', text: 'Cleanliness' }),
    ]
    const expected = {
      a: 'Cleanliness · 1',
      b: 'Cleanliness · 2',
      c: 'Cleanliness · 3',
    }
    expect(texts(distinguishLabels(set))).toEqual(expected)
    expect(texts(distinguishLabels([...set].reverse()))).toEqual(expected)
  })

  it('combines topic and number and skips labels already in use', () => {
    expect(
      texts(
        distinguishLabels([
          entry({ key: 'a' }),
          entry({ key: 'b' }),
          entry({ key: 'c', topic: 'facilities_equipment' }),
          entry({ key: 'm', text: 'Room (Cleanliness) · 1', source: 'manager' }),
        ]),
      ),
    ).toEqual({
      a: 'Room (Cleanliness) · 2',
      b: 'Room (Cleanliness) · 3',
      c: 'Room (Facilities and equipment)',
      m: 'Room (Cleanliness) · 1',
    })
  })

  it('keeps manager renames verbatim, even duplicated, and moves automatic rivals', () => {
    const labels = distinguishLabels([
      entry({ key: 'a', text: 'Room', source: 'manager' }),
      entry({ key: 'b', text: 'Room', source: 'manager' }),
      entry({ key: 'c' }),
    ])
    expect(texts(labels)).toEqual({ a: 'Room', b: 'Room', c: 'Room · 1' })
    expect(labels.get('a')?.source).toBe('manager')
    expect(labels.get('c')?.source).toBe('automatic')
  })

  it('numbers ten thousand collapsed groups in one pass', () => {
    const set = Array.from({ length: 10_000 }, (_, i) =>
      entry({
        key: String(i).padStart(5, '0'),
        text: 'Reported health concern',
        topic: null,
      }),
    )
    const labels = distinguishLabels(set)
    expect(labels.get('00000')?.text).toBe('Reported health concern · 1')
    expect(labels.get('09999')?.text).toBe('Reported health concern · 10000')
    expect(new Set([...labels.values()].map((l) => l.text)).size).toBe(10_000)
  })

  it('labels hidden and collapsed entries like any other, without ids in text', () => {
    const id = 'a0000000-0000-4000-8000-00000000000b'
    const labels = distinguishLabels([
      entry({ key: 'visible', order: 'a0000000-0000-4000-8000-00000000000a' }),
      entry({ key: 'hidden', order: id }),
    ])
    expect(texts(labels)).toEqual({ visible: 'Room · 1', hidden: 'Room · 2' })
    expect([...labels.values()].some((l) => l.text.includes(id.slice(-8)))).toBe(false)
  })
})

describe('isApprovedAutomaticLabel', () => {
  it('accepts every label this module emits', () => {
    for (const label of [
      'Room',
      'Sheets',
      'Cleanliness',
      'Room — dusty',
      'Room — dusty (Cleanliness) · 2',
      'Cleanliness · 1',
      'Reported health concern',
      'Reported health concern (Cleanliness)',
      'Reported safety concern · 2',
      'Other details',
      'Neutral feedback',
      'Good value',
      ...Object.values(REVIEW_TOPIC_LABELS_V3),
    ])
      expect(isApprovedAutomaticLabel(label), label).toBe(true)
  })

  it('rejects planted names, partial matches and unlisted words', () => {
    for (const label of [
      'Mila',
      'Room mila',
      'Room — mila',
      'Mila — dusty',
      'Room — health disclosure',
      'Room (Mila)',
      'Room · 0',
      'Room ·1',
      'Musty smell',
      'room',
      '',
    ])
      expect(isApprovedAutomaticLabel(label), label).toBe(false)
  })
})
