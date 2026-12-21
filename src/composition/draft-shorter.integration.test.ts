import { committedDrafts } from '#/contexts/ai/reply/draft-database.test-fixtures'
import { type DraftScenario } from '#/contexts/ai/reply/draft-channels.test-fixtures'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { moneyDecision } from '#/shared/ai-gateway/reply-stage.test-fixtures'
import { replyVoiceDetails, replyScenarioVoices } from '#/shared/db/schema'
import { shorterReplyMaxWords } from '#/shared/domain/reply-frame'
import { bodyWordCount } from '#/shared/reply-library/local-replies'
import type { DraftStart } from '#/shared/reply/draft-session'
import {
  LONG_BODY,
  SHORT_BODY,
  TWELVE_BODY,
  adopt,
  adoptFirstDraft,
  parkingSignature,
  requestOn,
  savedFrame,
  sentPayload,
  sessionOn,
  stagesOf,
  unverifiedTopic,
  writerSays,
  type Replica,
} from '#/contexts/ai/reply/draft-shorter.test-fixtures'

const NOTHING_PRIVATE_SENT = /Marta|Leo Park|desk@example|signerDigest|General Manager/u

describe.sequential('Shorter keeps the acknowledged signer of an adopted draft', () => {
  const scenario = committedDrafts()
  it('cuts the exact 30-word example to an 18-word body cap', () => {
    expect(bodyWordCount(LONG_BODY)).toBe(30)
    expect(shorterReplyMaxWords(bodyWordCount(LONG_BODY))).toBe(18)
    expect(bodyWordCount(SHORT_BODY)).toBe(18)
    expect(bodyWordCount(TWELVE_BODY)).toBe(12)
  })

  it.each(['directory signer', 'omitted signature'] as const)(
    'keeps the %s through a second classification, a capped writer and adoption on B',
    async (signer) => {
      const t = await scenario([
        moneyDecision,
        writerSays(LONG_BODY),
        moneyDecision,
        writerSays(SHORT_BODY),
      ])
      try {
        if (signer === 'omitted signature') await parkingSignature(t, 'omit')
        const { preview, b, reply } = await adoptFirstDraft(t)
        try {
          expect(preview.text.startsWith(LONG_BODY)).toBe(true)
          expect(preview.text.includes('Marta Blake')).toBe(signer === 'directory signer')
          const before = await savedFrame(b)
          expect(before).toMatchObject({
            scenario: 'money',
            topic: 'parking',
            shorter: null,
            signer:
              signer === 'directory signer'
                ? { kind: 'directory', id: t.source.signer, revision: 1 }
                : { kind: 'omit' },
          })

          const { request, screen } = await requestOn(t, b, reply, 'shorter')
          expect(screen.action?.shorter).toBe(true)
          expect(screen.action?.shorterTarget).toBe(request.target.kind)
          const result = await sessionOn(t, b).ordinary(request, t.actor)
          if (result.status !== 'writer_preview')
            throw Error('Expected a Shorter preview')
          expect(result).toMatchObject({ scenario: 'money', languageTag: 'en-Latn' })
          expect(result.text.startsWith(SHORT_BODY)).toBe(true)
          expect(result.text.includes('Marta Blake')).toBe(signer === 'directory signer')

          // One new classification and one capped writer; nothing about the
          // signer, contact or digest ever reaches the paid connector.
          expect(t.sent).toHaveLength(4)
          expect(sentPayload(t.sent[1]!).style.length.max).toBe(40)
          expect(sentPayload(t.sent[3]!).style.length).toEqual({ min: 15, max: 18 })
          expect(t.sent.join('')).not.toMatch(NOTHING_PRIVATE_SENT)
          expect(await stagesOf(t, request.requestKey)).toEqual(['classify', 'write'])
          expect(t.measure).toHaveBeenCalledTimes(2)
          expect(t.measure.mock.calls[1]![0].action).toEqual({
            intent: 'explicit',
            trigger: 'shorter',
          })

          // The prior draft stays until the new adoption succeeds.
          expect(await b.saved()).toMatchObject([
            { id: reply.id, stateRevision: 1, text: preview.text },
          ])
          const shorter = await adopt(t, b, request, result, 1)
          expect(shorter).toMatchObject({
            id: reply.id,
            stateRevision: 2,
            text: result.text,
            origin: 'provider',
            aiGenerated: true,
          })
          expect(await savedFrame(b)).toMatchObject({
            shorter: 18,
            signerDigest: before.signerDigest,
            signer: before.signer,
            indices: { signOff: before.indices.signOff },
          })
        } finally {
          await b.close()
        }
      } finally {
        await t.close()
      }
    },
  )

  it.each([
    { prior: 'other', was: 'Leo Park' },
    { prior: 'omit', was: null },
  ] as const)(
    'stops after the classifier when the new decision resolves a different signer (prior $prior)',
    async ({ prior, was }) => {
      const t = await scenario([
        moneyDecision,
        writerSays(LONG_BODY),
        unverifiedTopic,
        unverifiedTopic,
        writerSays(LONG_BODY),
      ])
      try {
        await parkingSignature(t, prior)
        const { preview, b, reply } = await adoptFirstDraft(t)
        try {
          expect(preview.text.includes('Marta Blake')).toBe(false)
          if (was) expect(preview.text).toContain(was)
          const { request } = await requestOn(t, b, reply, 'shorter')
          const api = sessionOn(t, b)
          expect(await api.ordinary(request, t.actor)).toEqual({
            status: 'unavailable',
            reason: 'shorter_unavailable',
          })
          // The classifier is settled and paid for; no writer was admitted.
          expect(t.sent).toHaveLength(3)
          expect(await stagesOf(t, request.requestKey)).toEqual(['classify'])
          expect(t.measure).toHaveBeenCalledOnce()
          expect(await b.saved()).toMatchObject([
            { id: reply.id, stateRevision: 1, text: preview.text },
          ])

          // A fresh ordinary draft is a separate click with its own key. It
          // may sign differently, and it never replaces the draft by itself.
          const { request: fresh } = await requestOn(t, b, reply, 'draft')
          expect(fresh.requestKey).not.toBe(request.requestKey)
          const ordinary = await api.ordinary(fresh, t.actor)
          if (ordinary.status !== 'writer_preview') throw Error('Expected a new draft')
          expect(ordinary.text).toContain('Marta Blake')
          expect(await stagesOf(t, fresh.requestKey)).toEqual(['classify', 'write'])
          expect(t.sent).toHaveLength(5)
          expect(t.sent.join('')).not.toMatch(NOTHING_PRIVATE_SENT)
          expect(await b.saved()).toMatchObject([
            { stateRevision: 1, text: preview.text },
          ])
        } finally {
          await b.close()
        }
      } finally {
        await t.close()
      }
    },
  )

  type Drift =
    | 'changed signer entry'
    | 'conflicting save'
    | 'manual edit'
    | 'twelve words'
  async function drift(
    t: DraftScenario,
    b: Replica,
    reply: Readonly<{ id: string; stateRevision: number }>,
    kind: Drift,
  ): Promise<Readonly<{ request: DraftStart; offered: boolean | undefined }>> {
    const save = (expected: typeof reply) =>
      b.api.command(
        {
          kind: 'text',
          reviewId: t.f.review,
          propertyId: t.f.property,
          replyInputVersion: t.typed.replyInputVersion,
          expectedReply: { id: expected.id, stateRevision: expected.stateRevision },
          text: 'Thanks for your message. We will look into the parking charge.',
          replyLanguageTag: 'en-Latn',
        },
        t.actor,
      )
    if (kind === 'changed signer entry') {
      await b.db
        .update(replyVoiceDetails)
        .set({ revision: 2, confirmedAt: t.f.nowDate() })
        .where(eq(replyVoiceDetails.id, t.source.signer))
    }
    if (kind === 'conflicting save') {
      // Another tab saves after this one asked for Shorter.
      const { request, screen } = await requestOn(t, b, reply, 'shorter')
      expect((await save(reply)).status).toBe('saved')
      return { request, offered: screen.action?.shorter }
    }
    if (kind === 'manual edit') {
      const saved = await save(reply)
      if (saved.status !== 'saved') throw Error('Manual edit refused')
      const { request, screen } = await requestOn(t, b, saved.reply, 'shorter')
      return { request, offered: screen.action?.shorter }
    }
    const { request, screen } = await requestOn(t, b, reply, 'shorter')
    return { request, offered: screen.action?.shorter }
  }

  it.each([
    'changed signer entry',
    'conflicting save',
    'manual edit',
    'twelve words',
  ] as const)('refuses Shorter before any paid call after %s', async (kind) => {
    const body = kind === 'twelve words' ? TWELVE_BODY : LONG_BODY
    const short = kind === 'twelve words'
    const decision = short
      ? {
          ...moneyDecision,
          case: 'unclear',
          primary: [1],
          primaryTopic: null,
          secondary: [],
          disputeRefs: [],
          praiseRefs: [],
          uncertainty: 'ordinary_ambiguity',
        }
      : moneyDecision
    const t = await scenario(
      [decision, { ...writerSays(body), mainPoint: decision.primary }, decision],
      short ? { text: 'It was one of those days, really.' } : undefined,
    )
    try {
      if (short) {
        await t.db.insert(replyScenarioVoices).values({
          organizationId: t.f.org,
          propertyId: t.f.property,
          scenario: 'unclear',
          topic: 'base',
          language: 'all',
          settings: { greeting: { action: 'omit' }, closing: { action: 'omit' } },
        })
      }
      const { preview, b, reply } = await adoptFirstDraft(t)
      try {
        expect(preview.text.startsWith(body)).toBe(true)
        const before = await b.saved()
        const { request, offered } = await drift(t, b, reply, kind)
        if (kind === 'conflicting save') expect(offered).toBe(true)
        else if (kind !== 'changed signer entry') expect(offered).toBe(false)
        const after = await b.saved()
        expect(await sessionOn(t, b).ordinary(request, t.actor)).toMatchObject({
          status: 'unavailable',
          reason: kind === 'conflicting save' ? 'unavailable' : 'shorter_unavailable',
        })
        expect(t.sent).toHaveLength(2)
        expect(await stagesOf(t, request.requestKey)).toEqual([])
        expect(t.measure).toHaveBeenCalledOnce()
        expect(await b.saved()).toEqual(after)
        if (kind === 'changed signer entry' || kind === 'twelve words')
          expect(after).toEqual(before)
      } finally {
        await b.close()
      }
    } finally {
      await t.close()
    }
  })
})
