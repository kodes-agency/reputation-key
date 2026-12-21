import {
  faultyOutput,
  pending,
  scenario,
} from '#/contexts/ai/reply/draft-channels.test-fixtures'
import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { describe, it, expect, vi } from 'vitest'
import { openDraftPreviewChannel } from '#/contexts/reputation/replies/ui/composer/draft-preview-channel'
import { userId as asUser } from '#/shared/domain/ids'
import {
  reviewSourceContents as contents,
  replyVoiceDetails,
  replies,
} from '#/shared/db/schema'
import { type DraftEvent, draftResultSchema } from '#/shared/reply/draft-session'
import { moneyDecision, moneyOutput } from '#/shared/ai-gateway/reply-stage.test-fixtures'
import { createDraftSessionService } from '#/contexts/ai/reply/draft-sessions.server'
import { readDraftMeasurementReport } from '#/shared/db/ai/draft-measurement-report'
import { recordDraftWriterGeneration } from '#/shared/db/ai/draft-generation-measurement'
import { replica } from '#/contexts/ai/reply/draft-handoff.test-fixtures'

describe.sequential('real review and AI owners, isolated paid connector', () => {
  const faulty = faultyOutput
  it('offers position zero only after a paid repair was definitively refused, with one authorisation for that choice', async () => {
    const t = await scenario([moneyDecision, faulty, faulty])
    try {
      const first = await t.api.ordinary(t.typed, t.actor)
      expect(first).toEqual({
        status: 'control',
        state: 'template_available',
        generation: 1,
        nonce: t.typed.nonce,
      })
      expect(t.sent).toHaveLength(3)
      expect(t.admission.release).toHaveBeenCalledTimes(3)
      const choose = { ...t.typed, kind: 'choose_template', position: 0 } as const
      expect(
        await t.api.ordinary({ ...choose, nonce: randomUUID() }, t.actor),
      ).toMatchObject({ status: 'control', state: 'unavailable' })
      const preview = await t.api.ordinary(choose, t.actor)
      expect(preview).toMatchObject({
        status: 'local_preview',
        scenario: 'money',
        reason: 'explicit_template',
        credential: expect.stringMatching(/^rv1\.local-preview-v1\./),
        text: expect.stringContaining('billing issue'),
      })
      expect(t.measure).toHaveBeenCalledOnce()
      expect(t.measure).toHaveBeenCalledWith(
        expect.objectContaining({ outcome: 'refused' }),
      )
      expect(t.outcome).toHaveBeenCalledWith(
        expect.objectContaining({ endState: 'delivered_local' }),
      )
      expect(await t.api.ordinary(choose, t.actor)).toMatchObject({
        status: 'control',
        state: 'unavailable',
      })
      expect(t.sent).toHaveLength(3)
    } finally {
      await t.close()
    }
  })
  it('withholds choice on a privacy refusal and never turns a classifier failure into praise', async () => {
    for (const answers of [
      [
        moneyDecision,
        {
          ...moneyOutput,
          replyText:
            'Contact us directly at personal@example.test about the payment concern.',
        },
      ],
      [{ ...moneyDecision, case: 'praise' }],
    ]) {
      const t = await scenario(answers)
      try {
        const channel = openDraftPreviewChannel(t.transport, t.typed, (e) =>
          t.events.push(e),
        )
        await channel.done
        expect(t.events.at(-1)).toMatchObject({ status: 'unavailable' })
        expect(JSON.stringify(t.events)).not.toMatch(
          /template_available|personal@|mainPoint|decisionId|contact|topic|operationId/i,
        )
        expect(t.sent).toHaveLength(answers.length)
        expect(t.measure).toHaveBeenCalledTimes(answers.length - 1)
      } finally {
        await t.close()
      }
    }
  })
  it('exposes a checked template on a live stream only after an explicit choice', async () => {
    const t = await scenario([moneyDecision, faulty, faulty])
    try {
      const c = openDraftPreviewChannel(t.transport, t.typed, (e) => t.events.push(e))
      await vi.waitFor(
        () =>
          expect(t.events).toContainEqual(
            expect.objectContaining({ state: 'template_available' }),
          ),
        { timeout: 3200 },
      )
      expect(JSON.stringify(t.events)).not.toMatch(
        /credential|text|case|money|customer|privacy|payment/i,
      )
      expect((await c.chooseTemplate()).state).toBe('in_progress')
      await c.done
      expect(t.events.at(-1)).toMatchObject({
        status: 'local_preview',
        scenario: 'money',
        reason: 'explicit_template',
      })
      expect(t.sent).toHaveLength(3)
    } finally {
      await t.close()
    }
  })
  it('shares a background writer, refuses a foreign actor and unreachable process, honours detach and does not bill twice', async () => {
    const t = await scenario()
    const block = pending(),
      inside = pending()
    try {
      t.intercept.mockImplementation(async (n) => {
        if (n === 2) {
          inside.release()
          await block.pause
        }
      })
      const start = { ...t.typed, preparation: 'automatic' } as const
      const c = openDraftPreviewChannel(t.transport, start, (e) => t.events.push(e))
      await inside.pause
      const join = { ...start, kind: 'join', nonce: randomUUID() } as const
      expect(
        await t.api.dispatch(join, { ...t.actor, userId: asUser('different') }, t.sink),
      ).toMatchObject({ state: 'unavailable' })
      expect(
        await createDraftSessionService(t.options).dispatch(join, t.actor, t.sink),
      ).toMatchObject({ state: 'unavailable' })
      expect(
        await t.api.dispatch({ ...join, voiceVersion: 'e'.repeat(64) }, t.actor, t.sink),
      ).toMatchObject({ state: 'unavailable' })
      const attached: DraftEvent[] = []
      expect(
        (
          await t.api.dispatch(join, t.actor, {
            ...t.sink,
            progress: (e) => attached.push(e),
            terminal: (e) => attached.push(e),
          })
        ).state,
      ).toBe('attached')
      expect((await c.promote()).state).toBe('promoted')
      expect((await c.promote()).state).toBe('promoted')
      await c.cancel()
      block.release()
      await Promise.all([t.done, c.done])
      expect(attached.at(-1)).toMatchObject({
        status: 'writer_preview',
        scenario: 'money',
      })
      expect(t.events.some((e) => e.status === 'writer_preview')).toBe(false)
      expect(t.outcome).toHaveBeenCalledWith(
        expect.objectContaining({ joined: true, endState: 'delivered_writer' }),
      )
      expect(t.measure).toHaveBeenCalledWith(
        expect.objectContaining({ action: { intent: 'background', trigger: 'draft' } }),
      )
      expect(t.sent).toHaveLength(2)
    } finally {
      block.release()
      await t.close()
    }
  })
  it('permits one background handoff before the writer starts and still measures a single generation', async () => {
    const t = await scenario()
    try {
      const claim = {
        ok: true as const,
        admissionId: randomUUID(),
        expiresAtEpochMillis: t.f.now() + 90000,
      }
      t.admission.acquire.mockResolvedValueOnce(claim).mockResolvedValueOnce({
        ok: false,
        code: 'admission_busy',
        retryAfterEpochMillis: t.f.now() + 1000,
        scope: 'global',
      } as never)
      const c = openDraftPreviewChannel(
        t.transport,
        { ...t.typed, preparation: 'automatic' },
        (e) => t.events.push(e),
      )
      await vi.waitFor(
        () =>
          expect(t.events.at(-1)).toMatchObject({ status: 'progress', step: 'waiting' }),
        { timeout: 2400 },
      )
      expect(t.sent).toHaveLength(1)
      expect((await c.promote()).state).toBe('promoted')
      await c.done
      expect(t.events.at(-1)).toMatchObject({ status: 'writer_preview' })
      expect(t.sent).toHaveLength(2)
      expect(t.admission.acquire).toHaveBeenLastCalledWith(
        expect.objectContaining({ lane: 'interactive' }),
      )
      expect(t.measure).toHaveBeenCalledOnce()
      expect(t.outcome).toHaveBeenCalledWith(
        expect.objectContaining({ joined: true, handoff: true }),
      )
    } finally {
      await t.close()
    }
  })
  it('one ordinary action on five stars handles the billing issue, attaches approved parts and saves nothing', async () => {
    const t = await scenario()
    try {
      const reply = await t.api.ordinary(t.typed, t.actor)
      expect(reply).toMatchObject({
        status: 'writer_preview',
        scenario: 'money',
        languageTag: 'en-Latn',
        guestLanguage: 'en-Latn',
        voiceVersion: t.typed.voiceVersion,
        profileVersion: t.typed.profileVersion,
      })
      expect(draftResultSchema.parse(reply)).toEqual(reply)
      expect(
        JSON.stringify(reply, (key, value) => (key === 'credential' ? undefined : value)),
      ).not.toMatch(
        /sentences|topic|operationId|decisionId|mainPoint|innerProof|measurement|provenance|usage|GPT/i,
      )
      expect(reply).toMatchObject({
        text: expect.stringContaining('General Manager'),
        credential: expect.stringMatching(/^rv1\.writer-preview-v1\./),
      })
      expect(t.sent).toHaveLength(2)
      expect(t.sent.join('')).not.toMatch(/desk@example|Marta Blake/u)
      expect(t.measure).toHaveBeenCalledTimes(1)
      expect(t.measure).toHaveBeenCalledWith(
        expect.objectContaining({
          outcome: 'ready',
          action: { intent: 'explicit', trigger: 'draft' },
        }),
      )
      expect(await t.rows()).toHaveLength(2)
      expect(
        await t.db.select().from(replies).where(eq(replies.reviewId, t.typed.reviewId)),
      ).toHaveLength(0)
      const other = createDraftSessionService(t.options)
      expect(
        await other.ordinary({ ...t.typed, nonce: randomUUID() }, t.actor),
      ).toMatchObject({ status: 'unavailable' })
      expect(t.sent).toHaveLength(2)
    } finally {
      await t.close()
    }
  })
  it.each([1, 2, 3])(
    'loses the last recipient while reserving stage %i, before the permit commits',
    async (stage) => {
      const t = await scenario([moneyDecision, faulty, moneyOutput])
      try {
        t.reserved.mockImplementation(async (sequence) => {
          if (sequence === stage) await t.api.disconnect(t.typed, t.actor)
        })
        const request = t.api.ordinary(t.typed, t.actor)
        await request
        await vi.waitFor(() => expect(t.admission.release).toHaveBeenCalledTimes(stage), {
          timeout: 3000,
        })
        expect(t.reserved).toHaveBeenCalledTimes(stage)
        expect(t.sent).toHaveLength(stage - 1)
        const stopped = (await t.rows()).find(
          (row) =>
            row.draftStage ===
            (stage === 1 ? 'classify' : stage === 2 ? 'write' : 'repair'),
        )
        expect(stopped).toMatchObject({
          costWindowId: null,
          budgetSettledAt: null,
          draftSettlement: null,
        })
        if (stage === 2) {
          const first = (await t.rows()).find((row) => row.draftStage === 'classify')
          expect(first?.draftSettlement).toBe('known_success')
        }
        const b = await replica(t)
        try {
          for (const [input] of t.measure.mock.calls)
            await recordDraftWriterGeneration(b.db, input)
          const report = await readDraftMeasurementReport(b.db, {
            propertyId: t.f.property,
          })
          expect(report).toMatchObject({
            totals: stage === 3 ? 1 : 0,
            v3Operations: {
              requests: 1,
              knownCharges: stage - 1,
              zeroSpendRefusals: 1,
              unresolved: 0,
              pending: 0,
            },
          })
          if (stage === 3) expect(report).toMatchObject({ rewriteRate: 0 })
        } finally {
          await b.close()
        }
      } finally {
        await t.close()
      }
    },
  )

  it.each(['replace', 'revoke', 'signature', 'access', 'urgent'] as const)(
    'checks %s during the writer admission transaction, after lane acquisition',
    async (cause) => {
      const t = await scenario()
      try {
        t.intercept.mockImplementation(async (n) => {
          if (n !== 2) return
          if (cause === 'replace')
            await t.db
              .update(contents)
              .set({ replyInputVersion: randomUUID() })
              .where(eq(contents.reviewId, t.typed.reviewId))
          if (cause === 'revoke')
            await t.f.fixture.changeConsent('move_reply_drafting_epoch')
          if (cause === 'signature')
            await t.db
              .update(replyVoiceDetails)
              .set({ revision: 2 })
              .where(eq(replyVoiceDetails.id, t.source.signer))
          if (cause === 'access') t.access.authorize.mockResolvedValue(false)
          if (cause === 'urgent')
            vi.spyOn(t.access.urgent, 'checkLocked').mockResolvedValue({
              status: 'conflict',
            })
        })
        expect(await t.api.ordinary(t.typed, t.actor)).toMatchObject({
          status: 'unavailable',
        })
        expect(t.sent).toHaveLength(1)
        expect((await t.rows()).map((row) => row.draftSettlement)).toEqual(
          expect.arrayContaining(['known_success', null]),
        )
      } finally {
        await t.close()
      }
    },
  )
  it('rejects explicit language for provider work and a mismatched client profile without any call', async () => {
    const t = await scenario()
    try {
      for (const cmd of [
        { ...t.typed, target: { kind: 'explicit' as const, tag: 'en-Latn' as const } },
        { ...t.typed, profileVersion: 'e'.repeat(64) },
      ]) {
        expect(await t.api.ordinary(cmd, t.actor)).toMatchObject({
          status: 'unavailable',
        })
      }
      expect(await t.rows()).toHaveLength(0)
      expect(t.sent).toHaveLength(0)
    } finally {
      await t.close()
    }
  })
})
