// One real composer through the NDJSON boundary and the second web pool.
// The only model answers are the scripted, synthetic examples below.
import {
  faultyOutput,
  pending,
  type DraftScenario,
} from '#/contexts/ai/reply/draft-channels.test-fixtures'
import { committedDrafts } from '#/contexts/ai/reply/draft-database.test-fixtures'
import { replica } from '#/contexts/ai/reply/draft-handoff.test-fixtures'
import { eq } from 'drizzle-orm'
import { describe, expect, it, vi } from 'vitest'
import type { InboxItemDetailResult } from '#/contexts/reputation/public-api'
import { createReplyWriter } from '#/contexts/reputation/replies/store.server'
import { replyFromRow } from '#/contexts/reputation/replies/reply-mapper.server'
import { createReviewedDraftEditor } from '#/contexts/reputation/replies/ui/composer/reviewed-draft-editor'
import { createPreviewSession } from '#/contexts/reputation/replies/ui/composer/reviewed-preview-session'
import type { ReviewedEditorActions } from '#/contexts/reputation/replies/ui/composer/reviewed-editor-actions'
import { moneyDecision, moneyOutput } from '#/shared/ai-gateway/reply-stage.test-fixtures'
import { exhaustedWriter } from '#/shared/ai-provider-control/reply-stages.test-fixtures'
import { recordDraftWriterGeneration } from '#/shared/db/ai/draft-generation-measurement'
import { recordDraftMeasurementEvent } from '#/shared/db/ai/draft-measurement-events'
import { readDraftMeasurementReport } from '#/shared/db/ai/draft-measurement-report'
import { properties, reviewSourceContents } from '#/shared/db/schema'
import { propertyReplyVoices } from '#/shared/db/schema/reply-library.schema'

async function compose(t: DraftScenario, b: Awaited<ReturnType<typeof replica>>) {
  const { propertyId, reviewId } = t.typed
  const screen = await b.read(await t.read(), t.actor)
  const events: Promise<void>[] = []
  const scope = {
    organizationId: t.f.org,
    propertyId,
    reviewId,
    actorUserId: t.actor.userId,
  }
  const detached = vi.fn()
  const actions: ReviewedEditorActions = {
    ordinary: (command, signal) => t.api.ordinary(command, t.actor, signal),
    transport: async (command, signal) => {
      const response = await t.transport(command, signal)
      if (command.kind === 'detach') detached()
      return response
    },
    send: (command) => b.api.command(command, t.actor),
    refresh: async () =>
      ({
        item: { sourceId: reviewId, propertyId, sourceType: 'review' },
        reply: null,
        replyDraftingAvailable: true,
        replyEditor: await b.read(await t.read(), t.actor),
        replyInputVersion: screen.replyInputVersion,
      }) as InboxItemDetailResult,
    remove: async (expected) => {
      const [row] = await b.saved()
      expect(row).toMatchObject(expected)
      const writer = createReplyWriter(b.db, t.f.nowDate, true)
      expect(await writer.drafts.deleteDraft(replyFromRow(row!))).toBe(true)
    },
    measure: (event) => {
      // Simulate duplicated event delivery. Each observation is idempotent.
      for (let i = 0; i < 2; i++)
        events.push(recordDraftMeasurementEvent(b.db, scope, event))
    },
    acknowledge: vi.fn(),
    submit: vi.fn(),
    load: vi.fn(),
    list: vi.fn(),
    check: vi.fn(),
    commitEdit: vi.fn(),
    previewEdit: vi.fn(),
  }
  t.measure.mockImplementation((input) => recordDraftWriterGeneration(t.db, input))
  const editor = createReviewedDraftEditor({ screen, reply: null }, () => actions)
  const session = createPreviewSession({ ...actions, useStream: true }, editor.activity)
  session.observe(screen, true)
  session.setDraftNoticeVisibility(() => true)
  const report = async () => {
    await Promise.all(events)
    return readDraftMeasurementReport(b.db, { propertyId })
  }
  async function adoptAndUndo(localName?: string) {
    const { request, preview } = session.read()
    if (!request || !preview) throw Error('Expected a complete preview')
    if (localName) {
      expect(preview.text).toContain(localName)
      expect(preview.text).not.toContain('Example Hotel')
    }
    expect(await b.saved()).toEqual([])
    expect(
      await editor.accept(request, preview, () => session.saving(request, preview)),
    ).toBe(true)
    session.accepted()
    expect(await b.saved()).toMatchObject([{ text: preview.text, stateRevision: 1 }])
    expect(editor.read()).toMatchObject({
      problem: null,
      canUndo: true,
      text: preview.text,
    })
    await editor.undo()
    expect(editor.read()).toMatchObject({ problem: null, canUndo: false, text: '' })
    expect(await b.saved()).toEqual([])
    expect(await b.selections()).toEqual([])
    expect(session.history()).toMatchObject([
      { shown: true, adopted: true, undo: true, restored: true },
    ])
  }
  return {
    session,
    detached,
    report,
    adoptAndUndo,
    close() {
      session.dispose()
      editor.dispose()
      expect(session.history()).toEqual([])
    },
  }
}

const cases = {
  written: [moneyDecision, moneyOutput],
  cancelled: [moneyDecision],
  repaired: [moneyDecision, faultyOutput, moneyOutput],
  fallback: [moneyDecision, exhaustedWriter],
  invalid: [{ ...moneyDecision, case: 'praise' }],
  unused: [moneyDecision, moneyOutput],
  rating: [],
  phrase: [],
}

type Journey = keyof typeof cases
type Composer = Awaited<ReturnType<typeof compose>>

const until = (test: () => void) => vi.waitFor(test, { timeout: 5000, interval: 20 })
const deliveredRoutes = {
  written: 'written',
  repaired: 'written',
  fallback: 'explicit_template',
  rating: 'rating',
  phrase: 'short_phrase',
} as const

async function prepareLocalReview(t: DraftScenario, kind: Journey) {
  if (kind !== 'rating' && kind !== 'phrase') return undefined
  const phrase = kind === 'phrase'
  const localName = phrase ? 'Juniper Salon' : 'Juniper House'
  await t.db
    .update(properties)
    .set({ defaultReplyLanguage: 'es-Latn' })
    .where(eq(properties.id, t.f.property))
  await t.db
    .update(propertyReplyVoices)
    .set({
      version: 2,
      overriddenFields: ['businessNameShort'],
      businessNameShort: localName,
    })
    .where(eq(propertyReplyVoices.propertyId, t.f.property))
  await t.db
    .update(reviewSourceContents)
    .set({ text: phrase ? 'Great haircut!' : null, languageCode: phrase ? 'en' : null })
    .where(eq(reviewSourceContents.reviewId, t.f.review))
  return localName
}

async function requestDraft(
  t: DraftScenario,
  { session, detached }: Composer,
  kind: Journey,
  block: ReturnType<typeof pending>,
) {
  if (kind !== 'cancelled' && kind !== 'repaired') {
    session.request({}, kind === 'unused')
    return
  }
  t.intercept.mockImplementation(async (call) => {
    if (call === 2) await block.pause
  })
  if (kind === 'cancelled') session.request({})
  else session.request({}, true)
  await until(() => expect(t.intercept).toHaveBeenCalledTimes(2))
  if (kind === 'repaired') {
    session.request({})
    expect(session.history()).toMatchObject([{ joined: true, automatic: true }])
    block.release()
    return
  }
  session.dismiss()
  await until(() => expect(detached).toHaveBeenCalledOnce())
  block.release()
  await until(() => expect(t.outcome).toHaveBeenCalledOnce())
}

async function assertJourneyOutcome(
  t: DraftScenario,
  { session, report, adoptAndUndo }: Composer,
  kind: Journey,
  localName: string | undefined,
) {
  if (kind === 'cancelled') {
    expect(session.read()).toMatchObject({ phase: 'idle', preview: null })
    expect(session.history()).toMatchObject([{ outcome: 'cancelled', shown: false }])
    expect(t.outcome).toHaveBeenCalledWith(
      expect.objectContaining({ endState: 'cancelled' }),
    )
    expect(await report()).toMatchObject({ totals: 0, v3Operations: { knownCharges: 1 } })
    return
  }
  if (kind === 'invalid') {
    await until(() => expect(session.read().phase).toBe('failed'))
    expect(session.history()).toMatchObject([{ outcome: 'unavailable', shown: false }])
    expect(await report()).toMatchObject({
      totals: 0,
      v3Operations: { knownCharges: 1, classifierOnly: 1 },
    })
    return
  }
  if (kind === 'fallback') {
    await until(() => expect(session.read().phase).toBe('choice'))
    session.choose()
  }
  await until(() => expect(session.read().phase).toBe('ready'))
  if (kind === 'unused') {
    expect(session.history()).toMatchObject([
      { outcome: 'delivered_writer', shown: false, adopted: false },
    ])
    expect(await report()).toMatchObject({
      totals: 1,
      shown: 0,
      adopted: 0,
      v3Operations: { knownCharges: 2 },
    })
    return
  }
  await adoptAndUndo(localName)
  const route = deliveredRoutes[kind]
  const count = route === 'written' ? 1 : 0
  expect(session.history()).toMatchObject([
    { outcome: route === 'written' ? 'delivered_writer' : 'delivered_local', route },
  ])
  expect(await report()).toMatchObject({
    totals: localName ? 0 : 1,
    shown: count,
    adopted: count,
    undo: { undone: count, readyV3: count },
    v3Operations: { knownCharges: cases[kind].length },
  })
}

describe.sequential('a single composer action from delivery through Undo', () => {
  const setup = committedDrafts()
  it.each([
    'written',
    'cancelled',
    'repaired',
    'fallback',
    'invalid',
    'unused',
    'rating',
    'phrase',
  ] as const)(
    'counts %s once including any charge, action and delivery',
    async (kind) => {
      const t = await setup(cases[kind])
      const block = pending()
      try {
        const localName = await prepareLocalReview(t, kind)
        const b = await replica(t)
        try {
          const composer = await compose(t, b)
          try {
            await requestDraft(t, composer, kind, block)
            await assertJourneyOutcome(t, composer, kind, localName)
            expect(t.sent).toHaveLength(cases[kind].length)
            expect(composer.session.history()).toHaveLength(1)
            // The writer can already have a claim when the last subscriber
            // leaves. Only the ledger can establish whether it ran.
            const generations = await Promise.all(
              t.measure.mock.results.map((result) => result.value),
            )
            expect(generations.filter(Boolean)).toHaveLength(
              localName || kind === 'invalid' || kind === 'cancelled' ? 0 : 1,
            )
            if (localName) expect(t.measure).not.toHaveBeenCalled()
            expect(await b.saved()).toEqual([])
          } finally {
            composer.close()
          }
        } finally {
          await b.close()
        }
      } finally {
        block.release()
        await t.close()
      }
    },
  )
})
