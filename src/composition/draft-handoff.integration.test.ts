import {
  faultyOutput,
  pending,
  scenario,
  type DraftScenario,
} from '#/contexts/ai/reply/draft-channels.test-fixtures'
import { randomUUID } from 'node:crypto'
import { eq, sql } from 'drizzle-orm'
import { describe, expect, it, vi } from 'vitest'
import { createDraftSessionService } from '#/contexts/ai/reply/draft-sessions.server'
import { recordDraftWriterGeneration } from '#/shared/db/ai/draft-generation-measurement'
import { moneyDecision } from '#/shared/ai-gateway/reply-stage.test-fixtures'
import {
  reviewSourceContents as contents,
  properties,
  aiExecutionControlHeads,
} from '#/shared/db/schema'
import type { DraftEvent, DraftStart } from '#/shared/reply/draft-session'

import { acceptance, replica } from '#/contexts/ai/reply/draft-handoff.test-fixtures'

async function local(
  t: DraftScenario,
  text: string | null,
  preparation: 'automatic' | 'explicit',
) {
  const automatic = preparation === 'automatic'
  if (automatic && !text)
    await t.db
      .update(properties)
      .set({ defaultReplyLanguage: 'es-Latn' })
      .where(eq(properties.id, t.f.property))
  await t.db
    .update(contents)
    .set({ text, languageCode: automatic && text ? 'en' : null })
    .where(eq(contents.reviewId, t.f.review))
  const asked: DraftStart = {
    ...(await t.read()),
    target: automatic
      ? text
        ? { kind: 'review_language' }
        : { kind: 'property_default' }
      : { kind: 'explicit', tag: 'es-Latn' },
    targetTag: automatic && text ? 'en-Latn' : 'es-Latn',
    preparation,
  }
  return asked
}

describe.sequential('a reviewed preview arrives on another web process', () => {
  it('refuses to wait for a stop while holding a Review for a writer acceptance', async () => {
    const t = await scenario()
    try {
      const result = await t.api.ordinary(t.typed, t.actor)
      if (result.status !== 'writer_preview') throw Error('Missing writer preview')
      const command = acceptance(t.typed, result)
      const b = await replica(t)
      try {
        await b.db.execute(sql`set local statement_timeout='850ms'`)
        await t.db.transaction(async (owner) => {
          const [target] = await owner
            .select()
            .from(aiExecutionControlHeads)
            .where(eq(aiExecutionControlHeads.scopeKey, 'capability:reply_drafting'))
            .for('update')
          expect(target).toBeDefined()
          await expect(b.api.command(command, t.actor)).rejects.toMatchObject({
            _tag: 'ReviewError',
            code: 'ai_suggestion_unavailable',
          })
        })
        expect(await b.saved()).toEqual([])
        expect(await b.api.command(command, t.actor)).toMatchObject({
          status: 'saved',
          reply: { stateRevision: 1 },
        })
      } finally {
        await b.close()
      }
    } finally {
      await t.close()
    }
  })
  it.each([null, 'Great haircut!'])(
    'joins automatic work for %s and accepts one local selection after the owner has gone',
    async (text) => {
      const t = await scenario()
      const block = pending()
      try {
        const start = await local(t, text, 'automatic')
        const preview = vi.fn<typeof t.options.inputs.localPreview>(async (...args) => {
          await block.pause
          return t.options.inputs.localPreview(...args)
        })
        const owner = createDraftSessionService({
          ...t.options,
          inputs: { ...t.options.inputs, localPreview: preview },
        })
        const initial: DraftEvent[] = []
        const closed = pending()
        await owner.dispatch(start, t.actor, {
          ...t.sink,
          progress: () => {},
          terminal: (event) => initial.push(event),
          close: closed.release,
        })
        await vi.waitFor(() => expect(preview).toHaveBeenCalledOnce())
        const join = { ...start, kind: 'join', nonce: randomUUID() } as const
        expect((await owner.dispatch(join, t.actor, t.sink)).state).toBe('attached')
        block.release()
        await Promise.all([closed.pause, t.done])
        const result = t.events.at(-1)
        if (result?.status !== 'local_preview')
          throw Error('Expected the checked local choice')
        expect(initial).toEqual([result])
        expect(result).toMatchObject({
          guestLanguage: text ? 'en-Latn' : null,
          target: start.target,
          languageTag: start.targetTag,
          reason: text ? 'short_phrase' : 'rating',
        })
        expect(preview).toHaveBeenCalledOnce()
        expect(t.sent).toEqual([])
        expect(t.admission.acquire).not.toHaveBeenCalled()
        expect(t.measure).not.toHaveBeenCalled()
        expect(await t.rows()).toEqual([])
        const b = await replica(t)
        try {
          expect(await b.saved()).toEqual([])
          const command = acceptance(start, result)
          const saved = await b.api.command(command, t.actor)
          expect(saved).toMatchObject({
            reply: {
              text: result.text,
              origin: 'local',
              aiGenerated: false,
              stateRevision: 1,
              replyLanguageTag: start.targetTag,
            },
          })
          expect(await b.api.command(command, t.actor)).toEqual(saved)
          expect(await b.selections()).toHaveLength(1)
        } finally {
          await b.close()
        }
      } finally {
        block.release()
        await t.close()
      }
    },
  )

  it.each(['rating', 'short_phrase', 'explicit_template'] as const)(
    'rejects a regrant between the first eligible %s preview and its first adoption',
    async (route) => {
      const fallback = route === 'explicit_template'
      const t = await scenario(
        fallback ? [moneyDecision, faultyOutput, faultyOutput] : [],
      )
      try {
        const start = fallback
          ? t.typed
          : await local(t, route === 'rating' ? null : 'Great haircut!', 'automatic')
        const first = await t.api.ordinary(start, t.actor)
        if (fallback)
          expect(first).toMatchObject({ status: 'control', state: 'template_available' })
        const preview = fallback
          ? await t.api.ordinary(
              { ...start, kind: 'choose_template', position: 0 },
              t.actor,
            )
          : first
        if (preview.status !== 'local_preview') throw Error('Expected a local preview')
        expect(preview.reason).toBe(route)
        const b = await replica(t)
        try {
          await t.f.fixture.changeConsent('move_reply_drafting_epoch', b.db)
          await expect(
            b.api.command(acceptance(start, preview), t.actor),
          ).rejects.toMatchObject({ code: 'invalid_transition' })
          expect(await b.saved()).toEqual([])
          expect(await b.selections()).toEqual([])
        } finally {
          await b.close()
        }
        expect(t.sent).toHaveLength(fallback ? 3 : 0)
      } finally {
        await t.close()
      }
    },
  )

  it('lets an explicit phrase be prepared and accepted while drafting is off', async () => {
    const t = await scenario([])
    try {
      await t.f.fixture.changeConsent('revoke')
      const start = await local(t, 'Great haircut!', 'explicit')
      const result = await t.api.ordinary(start, t.actor)
      if (result.status !== 'local_preview')
        throw Error('Expected an explicit local preview')
      const b = await replica(t)
      try {
        const saved = await b.api.command(acceptance(start, result), t.actor)
        expect(saved).toMatchObject({
          reply: { origin: 'local', text: result.text, replyLanguageTag: 'es-Latn' },
        })
        expect(await b.selections()).toHaveLength(1)
      } finally {
        await b.close()
      }
      expect(t.sent).toEqual([])
      expect(t.access.authorize).not.toHaveBeenCalled()
      expect(await t.rows()).toEqual([])
    } finally {
      await t.close()
    }
  })

  it.each(['writer', 'explicit_template'] as const)(
    'accepts a five-star billing %s on B with exactly the checked authority and no further provider calls',
    async (route) => {
      const fallback = route === 'explicit_template'
      const t = await scenario(
        fallback ? [moneyDecision, faultyOutput, faultyOutput] : undefined,
      )
      try {
        const first = await t.api.ordinary(t.typed, t.actor)
        const result = fallback
          ? await t.api.ordinary(
              { ...t.typed, kind: 'choose_template', position: 0 },
              t.actor,
            )
          : first
        if (result.status !== 'local_preview' && result.status !== 'writer_preview')
          throw Error('No preview')
        expect(result).toMatchObject({
          status: fallback ? 'local_preview' : 'writer_preview',
          scenario: 'money',
        })
        expect(result.text).toContain('Marta Blake')
        expect(result.text).toContain('desk@example.test')
        const b = await replica(t)
        try {
          const input = t.measure.mock.calls[0]?.[0]
          if (!input) throw Error('Expected one writer measurement')
          await recordDraftWriterGeneration(b.db, input)
          const command = acceptance(t.typed, result)
          const saved = await b.api.command(command, t.actor)
          if (saved.status !== 'saved') throw Error('Missing acknowledgement')
          expect(saved.reply).toMatchObject({
            stateRevision: 1,
            origin: fallback ? 'local' : 'provider',
            text: result.text,
            aiGenerated: !fallback,
          })
          expect(await b.api.command(command, t.actor)).toEqual(saved)
          const selection = await b.selections()
          expect(selection).toHaveLength(fallback ? 1 : 0)
          expect(JSON.stringify(selection)).not.toMatch(
            /decisionId|operationId|Marta|desk@example|authorizationLineage/i,
          )
          if (fallback) await t.f.fixture.changeConsent('revoke', b.db)
          const screen = await b.read(
            {
              reviewId: t.f.review,
              propertyId: t.f.property,
              replyInputVersion: t.typed.replyInputVersion,
              expectedReply: { id: saved.reply.id, stateRevision: 1 },
              observedCycle: 0,
            },
            t.actor,
          )
          expect(screen.action?.decision.kind).toBe('submit')
          expect(screen.action?.shorter).toBe(!fallback)
          expect(screen.action?.shorterTarget).toBe(
            fallback ? undefined : t.typed.target.kind,
          )
        } finally {
          await b.close()
        }
        expect(t.sent).toHaveLength(fallback ? 3 : 2)
        expect(t.measure).toHaveBeenCalledOnce()
      } finally {
        await t.close()
      }
    },
  )
})
