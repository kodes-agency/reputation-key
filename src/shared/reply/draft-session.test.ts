import { describe, it, expect } from 'vitest'
import {
  draftCommandSchema,
  draftEventSchema,
  draftStreamFrameSchema,
  draftResultSchema,
} from './draft-session'
const uuid = '63c14fbc-9c55-47d8-a906-72a85754cc51'
const identity = {
  v: 3 as const,
  propertyId: uuid,
  reviewId: uuid,
  expectedReply: null,
  observedCycle: null,
  requestKey: uuid,
  replyInputVersion: uuid,
  voiceVersion: '1'.repeat(64),
  profileVersion: '2'.repeat(64),
  catalogueVersion: '3'.repeat(64),
  target: { kind: 'review_language' },
  targetTag: null,
  nonce: uuid,
  generation: 1,
  preparation: 'explicit',
  trigger: 'draft',
}
const start = { ...identity, kind: 'start' }
const preview = {
  status: 'writer_preview',
  scenario: 'money',
  text: 'Let us check this charge with you directly.',
  target: identity.target,
  languageTag: 'en-Latn',
  guestLanguage: 'en-Latn',
  overrides: [],
  credential: 'rv1.writer-preview-v1.opaque',
  expiresAt: 1700000000000,
  voiceVersion: identity.voiceVersion,
  profileVersion: identity.profileVersion,
  catalogueVersion: identity.catalogueVersion,
  replyInputVersion: uuid,
}
describe('one narrow contract for manager draft requests and both delivery channels', () => {
  it('scopes every attachment, promotion, choice and detach to the full draft', () => {
    for (const kind of [
      'start',
      'join',
      'reattach',
      'promote',
      'choose_template',
      'detach',
    ]) {
      const cmd = {
        ...start,
        kind,
        ...(kind === 'reattach'
          ? { generation: 2 }
          : kind === 'choose_template'
            ? { position: 0 }
            : {}),
      }
      expect(draftCommandSchema.parse(cmd)).toEqual(cmd)
      for (const field of [
        'requestKey',
        'reviewId',
        'propertyId',
        'profileVersion',
        'voiceVersion',
        'replyInputVersion',
        'expectedReply',
        'catalogueVersion',
        'target',
        'targetTag',
        'nonce',
        'generation',
      ]) {
        expect(draftCommandSchema.safeParse({ ...cmd, [field]: undefined }).success).toBe(
          false,
        )
      }
      for (const field of [
        'actor',
        'grant',
        'organizationId',
        'maxWords',
        'credential',
        'case',
        'scope',
        'deadline',
        'topic',
        'predecessor',
        'reviewText',
      ]) {
        expect(draftCommandSchema.safeParse({ ...cmd, [field]: 'hidden' }).success).toBe(
          false,
        )
      }
    }
  })
  it('rejects mixed language, generation, automatic, base and position claims', () => {
    const explicit = {
      ...start,
      target: { kind: 'explicit', tag: 'es-Latn' },
      targetTag: 'es-Latn',
    }
    expect(draftCommandSchema.parse(explicit)).toEqual(explicit)
    for (const bad of [
      { ...explicit, targetTag: null },
      {
        ...explicit,
        target: { kind: 'explicit', tag: 'es-Latn-ES' },
        targetTag: 'es-Latn-ES',
      },
      { ...start, kind: 'choose_template', position: 1 },
      { ...start, generation: 2 },
      { ...start, kind: 'reattach' },
      { ...start, kind: 'disconnect' },
      { ...start, nonce: 'short' },
      { ...start, trigger: 'shorter' },
      { ...start, preparation: 'automatic', tone: 'casual' },
      { ...start, observedCycle: 2 },
      {
        ...start,
        preparation: 'automatic',
        expectedReply: { id: uuid, stateRevision: 1 },
        observedCycle: 0,
      },
    ]) {
      expect(draftCommandSchema.safeParse(bad).success).toBe(false)
    }
  })
  it('bounds the outward union, including nested fields and end reasons', () => {
    const progress = { status: 'progress', step: 'writing' }
    expect(draftEventSchema.parse(progress)).toEqual(progress)
    expect(draftResultSchema.safeParse(progress).success).toBe(false)
    const control = {
      status: 'control',
      state: 'template_available',
      generation: 1,
      nonce: uuid,
    }
    const end = { status: 'unavailable', reason: 'changed' }
    const local = {
      ...preview,
      credential: 'rv1.local-preview-v1.opaque',
      status: 'local_preview',
      reason: 'rating',
      scenario: 'stars_1_2',
      target: { kind: 'explicit', tag: 'en-Latn' },
      guestLanguage: null,
    }
    for (const value of [control, end, preview, local]) {
      expect(draftResultSchema.parse(value)).toEqual(value)
      expect(
        draftStreamFrameSchema.parse({ v: 3, sequence: 1, event: value }),
      ).toMatchObject({ event: value })
      for (const field of [
        'decisionId',
        'sentences',
        'mainPoint',
        'provider',
        'innerProof',
        'operationId',
        'measurementId',
        'joined',
        'subscribers',
        'metadata',
        'sourceDigest',
        'providerMessage',
        'signature',
        'contact',
        'position',
      ]) {
        expect(draftEventSchema.safeParse({ ...value, [field]: 'secret' }).success).toBe(
          false,
        )
      }
    }
    for (const invalid of [
      { ...progress, text: 'early' },
      { ...progress, step: 'answering' },
      { ...end, reason: 'trace' },
      { ...control, count: 3 },
      { ...preview, credential: '' },
      { ...preview, credential: local.credential },
      { ...local, credential: preview.credential },
      { ...preview, target: local.target },
      { ...preview, overrides: ['money', 'money'] },
      { ...preview, target: { ...preview.target, topic: 'parking' } },
      { ...local, guestLanguage: 'en-Latn' },
      { ...local, languageTag: 'es-Latn' },
      { ...local, reason: 'explicit_template' },
    ])
      expect(draftEventSchema.safeParse(invalid).success).toBe(false)
  })
})
