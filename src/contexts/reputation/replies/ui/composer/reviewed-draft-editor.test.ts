import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { InboxItemDetailResult } from '#/contexts/reputation/public-api'
import type { DraftDeliveryCommand } from '../../reply-delivery.contracts'
import type { SavedReply } from '../../saved-reply.contracts'
import type { DraftStart } from '#/shared/reply/draft-session'
import { createReviewedDraftEditor } from './reviewed-draft-editor'
import {
  editorRead,
  previewDraft,
  scope,
  pair,
  generation,
  savedReply,
} from './reviewed-editor-fixtures'
import { deliveryBase } from './reviewed-screen'
import type { ReviewedEditorActions, DeliveryOutcome } from './reviewed-editor-actions'
import type { ReviewedBase } from './reviewed-acknowledgement'

function harness(reply: SavedReply | null = savedReply()) {
  let current: ReviewedBase = { reply, screen: editorRead(reply) }
  let drafting = true
  const send = vi.fn<ReviewedEditorActions['send']>(
    async (data: DraftDeliveryCommand) => {
      if (!('text' in data)) throw Error('Expected text')
      const provider = data.kind === 'accept_provider'
      const next = savedReply({
        stateRevision: (data.expectedReply?.stateRevision ?? 0) + 1,
        text: data.text,
        replyLanguageTag: data.kind === 'text' ? data.replyLanguageTag : 'en-Latn',
        origin: provider ? 'provider' : 'manual',
        aiGenerated: provider,
        measurementGenerationId: provider
          ? generation
          : (current.reply?.measurementGenerationId ?? null),
      })
      return {
        status: 'saved',
        reply: next,
        predecessor:
          data.kind === 'restore' ? 'none' : data.expectedReply ? 'saved' : 'absent',
        restoreReceipt: data.expectedReply ? 'rv1.reply-restore-v1.receipt' : null,
      }
    },
  )
  const acknowledge = vi.fn<ReviewedEditorActions['acknowledge']>((_before, saved) => {
    current = { screen: editorRead(saved), reply: saved }
  })
  const refresh = vi.fn(
    async () =>
      ({
        item: {
          sourceId: scope.reviewId,
          propertyId: scope.propertyId,
          sourceType: 'review',
        },
        reply: current.reply,
        replyDraftingAvailable: drafting,
        replyEditor: current.screen,
        replyInputVersion: current.screen.replyInputVersion,
      }) as InboxItemDetailResult,
  )
  const actions = {
    refresh,
    reviewedBase: vi.fn(),
    reread: vi.fn(),
    send,
    acknowledge,
    remove: vi.fn<ReviewedEditorActions['remove']>(async () => {}),
    submit: vi.fn(async () => ({})),
    measure: vi.fn(),
    load: vi.fn(),
    list: vi.fn(),
    ordinary: vi.fn(),
    transport: vi.fn(),
    check: vi.fn(),
    commitEdit: vi.fn(),
    previewEdit: vi.fn(),
  }
  const store = createReviewedDraftEditor(current, () => actions)
  const start: DraftStart = {
    ...deliveryBase(current.screen),
    ...scope,
    v: 3,
    kind: 'start',
    target: { kind: 'review_language' },
    targetTag: 'en-Latn',
    requestKey: crypto.randomUUID(),
    nonce: crypto.randomUUID(),
    generation: 1,
    observedCycle: current.screen.observedCycle,
    preparation: 'explicit',
    trigger: 'draft',
    voiceVersion: current.screen.voiceVersion,
    profileVersion: current.screen.profileVersion,
    catalogueVersion: current.screen.catalogueVersion,
  }
  return {
    store,
    actions,
    send,
    start,
    read: store.read,
    set: (value: ReviewedBase) => {
      current = value
    },
    current: () => current,
    withdraw: () => {
      drafting = false
    },
  }
}

/** Keeps the answer to the next save back until the returned call. */
function holdNextSave(h: ReturnType<typeof harness>) {
  const answer = h.send.getMockImplementation()!
  const gate = Promise.withResolvers<void>()
  h.send.mockImplementationOnce(async (command) => {
    await gate.promise
    return answer(command)
  })
  return gate.resolve
}

/** Starts a save of `text` and keeps its answer back until `finish`. */
function heldSave(h: ReturnType<typeof harness>, text: string) {
  const finish = holdNextSave(h)
  h.store.type(text)
  return { saving: h.store.flush(), finish }
}
describe('one acknowledged editor', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())
  it('undoes with one press while the typed words are still being saved', async () => {
    const h = harness()
    const before = h.read().text
    const { saving, finish } = heldSave(h, 'Words the manager takes back.')
    const undoing = h.store.undo()
    expect(h.read()).toMatchObject({
      busy: 'save',
      text: 'Words the manager takes back.',
    })
    finish()
    await Promise.all([saving, undoing])
    expect(h.send.mock.calls.map(([command]) => command.kind)).toEqual([
      'text',
      'restore',
    ])
    expect(h.read()).toMatchObject({
      text: before,
      dirty: false,
      busy: null,
      problem: null,
    })
  })
  it('keeps words typed after Undo was pressed during a save', async () => {
    const h = harness()
    const { saving, finish } = heldSave(h, 'Words being saved.')
    const undoing = h.store.undo()
    h.store.type('Newer words.')
    finish()
    await Promise.all([saving, undoing])
    expect(h.read()).toMatchObject({ text: 'Newer words.', dirty: true, problem: null })
  })
  it('sends the newest words once when Send is pressed during a save', async () => {
    const h = harness()
    const { saving, finish } = heldSave(h, 'Words being saved.')
    h.store.type('The newest words.')
    // Leaving the field saves too, so the press is not the only one that waits.
    const leaving = h.store.flush()
    const pressed = [h.store.submit(), h.store.submit()]
    finish()
    await Promise.all([saving, leaving])
    expect(await Promise.all(pressed)).toEqual([true, false])
    expect(h.send.mock.calls.map(([command]) => command)).toMatchObject([
      { kind: 'text', text: 'Words being saved.' },
      { kind: 'text', text: 'The newest words.' },
    ])
    expect(h.actions.submit).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ expectedReply: { ...pair, stateRevision: 9 } }),
    )
  })
  it('sends nothing when words were typed after Send was pressed during a save', async () => {
    const h = harness()
    const { saving, finish } = heldSave(h, 'Words on the screen.')
    const sending = h.store.submit()
    h.store.type('Words on the')
    finish()
    await saving
    expect(await sending).toBe(false)
    expect(h.actions.submit).not.toHaveBeenCalled()
    expect(h.read()).toMatchObject({ text: 'Words on the', problem: null, busy: null })
  })
  it('lets everyone who waits for a save go on with the newest words saved', async () => {
    const h = harness()
    const { saving, finish } = heldSave(h, 'Words being saved.')
    h.store.type('The newest words.')
    const waiting = [h.store.flush(), h.store.flush()]
    finish()
    expect(await Promise.all([saving, ...waiting])).toEqual([true, true, true])
    expect(h.send).toHaveBeenCalledTimes(2)
    expect(h.read()).toMatchObject({ text: 'The newest words.', dirty: false })
  })
  it('sends once when Send is pressed while a failed save is tried again', async () => {
    const h = harness()
    h.send.mockRejectedValueOnce(Error('connection'))
    h.store.type('Words nobody confirmed.')
    await h.store.flush()
    expect(h.read().problem).toBe('retry')
    const finish = holdNextSave(h)
    const retrying = h.store.retry()
    const sending = h.store.submit()
    expect(h.read().busy).toBe('save')
    finish()
    expect(await Promise.all([retrying, sending])).toEqual([true, true])
    expect(h.send).toHaveBeenCalledTimes(2)
    expect(h.actions.submit).toHaveBeenCalledOnce()
  })
  it('sends nothing when the save it waited for fails', async () => {
    const h = harness()
    h.send.mockRejectedValueOnce(Error('connection'))
    h.store.type('Words nobody confirmed.')
    await h.store.flush()
    h.send.mockRejectedValueOnce(Error('connection'))
    const retrying = h.store.retry()
    expect(await h.store.submit()).toBe(false)
    expect(await retrying).toBe(false)
    expect(h.actions.submit).not.toHaveBeenCalled()
    expect(h.read()).toMatchObject({ problem: 'retry', busy: null })
  })
  it('flushes pending text before submission and uses the save pair and reviewed guest only', async () => {
    const h = harness(null)
    h.store.type('Thank you for staying with us.')
    await h.store.submit()
    expect(h.send).toHaveBeenCalledExactlyOnceWith({
      ...scope,
      kind: 'text',
      expectedReply: null,
      text: 'Thank you for staying with us.',
      replyLanguageTag: null,
    })
    expect(h.actions.submit).toHaveBeenCalledExactlyOnceWith({
      reviewId: scope.reviewId,
      expectedReply: { id: pair.id, stateRevision: 1 },
      expectedInputVersion: scope.replyInputVersion,
    })
    expect(h.send.mock.invocationCallOrder[0]!).toBeLessThan(
      h.actions.submit.mock.invocationCallOrder[0]!,
    )
  })
  it('will not submit an unidentified or changed save', async () => {
    const h = harness()
    h.send.mockResolvedValueOnce({
      status: 'saved',
      reply: savedReply({ stateRevision: 0, text: 'My newer text' }),
      predecessor: 'saved',
      restoreReceipt: null,
    })
    h.store.type('My newer text')
    await h.store.submit()
    expect(h.read()).toMatchObject({ text: 'My newer text', problem: 'retry' })
    expect(h.actions.acknowledge).not.toHaveBeenCalled()
    expect(h.actions.submit).not.toHaveBeenCalled()
  })
  it('keeps only acknowledged edits and submissions in this session and clears them on access loss', async () => {
    const h = harness()
    const log = h.store.activity
    const action = log.start(h.start, 'written')
    action.shown = true
    log.finish(action, 'delivered_writer')
    expect(await h.store.accept(h.start, previewDraft())).toBe(true)
    h.store.type('Thank you for the detailed feedback about breakfast.')
    expect(log.history()).toMatchObject([
      { adopted: true, edited: false, submitted: false },
    ])
    expect(await h.store.submit()).toBe(true)
    expect(log.history()).toMatchObject([
      { adopted: true, edited: true, submitted: true },
    ])
    expect(JSON.stringify(log.history())).not.toContain('breakfast')
    h.store.clear()
    expect(log.history()).toEqual([])
  })
  it('retries the identical acceptance after a lost response and restores via the private receipt', async () => {
    const h = harness()
    const preview = previewDraft()
    const log = h.store.activity
    const action = log.start(h.start, 'written')
    action.shown = true
    log.finish(action, 'delivered_writer')
    h.send.mockRejectedValueOnce(Error('connection'))
    await h.store.accept(h.start, preview)
    expect(log.history()).toMatchObject([{ adopted: false, undo: false }])
    expect(h.read()).toMatchObject({ text: 'My original draft', problem: 'retry' })
    await h.store.submit()
    expect(h.send).toHaveBeenCalledTimes(1)
    expect(h.actions.submit).not.toHaveBeenCalled()
    await h.store.retry()
    const received = h.send.mock.calls.map((c) => c[0])
    expect(received).toHaveLength(2)
    expect(received[1]).toEqual(received[0])
    expect(received[1]).toEqual({
      ...scope,
      expectedReply: pair,
      requestKey: h.start.requestKey,
      text: preview.text,
      credential: preview.credential,
      kind: 'accept_provider',
    })
    expect(h.read()).toMatchObject({
      text: preview.text,
      canUndo: true,
      problem: null,
      base: { reply: { origin: 'provider', stateRevision: 8 } },
    })
    expect(log.history()).toMatchObject([{ adopted: true, undo: false }])
    await h.store.undo()
    expect(log.history()).toMatchObject([{ adopted: true, undo: true, restored: true }])
    expect(h.send).toHaveBeenLastCalledWith({
      ...scope,
      expectedReply: { ...pair, stateRevision: 8 },
      kind: 'restore',
      receipt: 'rv1.reply-restore-v1.receipt',
      text: 'My original draft',
    })
    expect(h.read()).toMatchObject({
      text: 'My original draft',
      base: { reply: { origin: 'manual', stateRevision: 9 } },
      canUndo: false,
    })
    expect(h.actions.measure).toHaveBeenCalledExactlyOnceWith({
      version: 'v3',
      requestKey: h.start.requestKey,
      event: 'undo',
    })
    expect(JSON.stringify(h.actions.acknowledge.mock.calls)).not.toContain('rv1.')
  })
  it('retains the manager’s later typing while a save is in flight and uses the acknowledged successor as the next base', async () => {
    const h = harness()
    const wait = Promise.withResolvers<DeliveryOutcome>()
    h.send.mockReturnValueOnce(wait.promise)
    h.store.type('Version one')
    await vi.advanceTimersByTimeAsync(1200)
    expect(h.send).toHaveBeenCalledTimes(1)
    h.store.type('Version two')
    wait.resolve({
      status: 'saved',
      reply: savedReply({ text: 'Version one', stateRevision: 8 }),
      restoreReceipt: null,
      predecessor: 'saved',
    })
    await vi.advanceTimersByTimeAsync(1500)
    expect(h.read().text).toBe('Version two')
    expect(h.send).toHaveBeenLastCalledWith(
      expect.objectContaining({
        kind: 'text',
        text: 'Version two',
        expectedReply: { ...pair, stateRevision: 8 },
      }),
    )
  })
  it('allows a new verified selection over review-only words without first saving those words', async () => {
    const h = harness()
    await h.store.accept(h.start, previewDraft())
    h.send.mockRejectedValueOnce(Error('lost receipt'))
    await h.store.undo()
    const base = h.read().base.screen
    const fresh = {
      ...h.start,
      ...deliveryBase(base),
      requestKey: crypto.randomUUID(),
      nonce: crypto.randomUUID(),
    }
    expect(
      await h.store.accept(fresh, { ...previewDraft(), text: 'Another checked draft' }),
    ).toBe(true)
    expect(h.read().text).toBe('Another checked draft')
    expect(h.send.mock.calls.map(([command]) => command.kind)).toEqual([
      'accept_provider',
      'restore',
      'accept_provider',
    ])
  })
  it('keeps refused words protected if an edit is undone before the timer fires', async () => {
    const h = harness()
    await h.store.accept(h.start, previewDraft())
    h.send.mockRejectedValueOnce(Error('lost receipt'))
    await h.store.undo()
    const prior = h.read().text
    h.store.type(prior + '!')
    h.store.type(' ' + prior + '\n')
    await vi.advanceTimersByTimeAsync(1500)
    await h.store.submit()
    expect(h.read().problem).toBe('review_only')
    expect(h.send).toHaveBeenCalledTimes(2)
    expect(h.actions.submit).not.toHaveBeenCalled()
  })

  it('a lost acceptance over a refused Undo does not auto-save those words after Retry', async () => {
    const h = harness()
    await h.store.accept(h.start, previewDraft())
    h.send.mockRejectedValueOnce(Error('expired'))
    await h.store.undo()
    const fresh = {
      ...h.start,
      ...deliveryBase(h.read().base.screen),
      requestKey: crypto.randomUUID(),
      nonce: crypto.randomUUID(),
    }
    const checked = { ...previewDraft(), text: 'Thank you for visiting the garden.' }
    h.send.mockRejectedValueOnce(Error('offline'))
    await h.store.accept(fresh, checked)
    expect(h.read().problem).toBe('retry')
    expect(await h.store.retry()).toBe(true)
    await vi.advanceTimersByTimeAsync(1500)
    expect(h.read()).toMatchObject({
      dirty: false,
      problem: null,
      text: checked.text,
      base: { reply: { origin: 'provider', stateRevision: 9 } },
    })
    expect(h.send).toHaveBeenCalledTimes(4)
    expect(h.send.mock.calls[2]).toEqual(h.send.mock.calls[3])
  })

  it('does not silently treat an earlier AI adoption as human when its receipt is refused', async () => {
    const h = harness(
      savedReply({
        origin: 'provider',
        aiGenerated: true,
        text: 'A previous suggestion',
      }),
    )
    await h.store.accept(h.start, previewDraft())
    h.send.mockRejectedValueOnce(Error('expired'))
    await h.store.undo()
    expect(h.read()).toMatchObject({
      text: 'A previous suggestion',
      problem: 'review_only',
    })
    h.store.type(' A previous suggestion ')
    await h.store.submit()
    await vi.advanceTimersByTimeAsync(3000)
    expect(h.actions.submit).not.toHaveBeenCalled()
    expect(h.send).toHaveBeenCalledTimes(2)
    h.store.type('We will review this with our team.')
    await vi.advanceTimersByTimeAsync(1000)
    expect(h.send).toHaveBeenLastCalledWith(
      expect.objectContaining({
        kind: 'text',
        text: 'We will review this with our team.',
      }),
    )
  })
  it('deletes only an exact inserted draft and does not retry a failed delete', async () => {
    const h = harness(null)
    await h.store.accept(h.start, previewDraft())
    await h.store.undo()
    expect(h.actions.remove).toHaveBeenCalledExactlyOnceWith({
      ...pair,
      stateRevision: 1,
    })
    expect(h.read()).toMatchObject({ text: '', canUndo: false, base: { reply: null } })
    expect(h.send).toHaveBeenCalledTimes(1)
  })
  it.each(['guest', 'reply', 'settings'] as const)(
    'rejects a stale %s on revalidation before adoption',
    async (change) => {
      const h = harness()
      const newer = change === 'reply' ? savedReply({ stateRevision: 8 }) : savedReply()
      const fresh = editorRead(newer)
      const input = crypto.randomUUID()
      const screen =
        change === 'guest'
          ? {
              ...fresh,
              replyInputVersion: input,
              action: { ...fresh.action!, expectedInputVersion: input },
            }
          : change === 'settings'
            ? { ...fresh, profileVersion: 'f'.repeat(64) }
            : fresh
      h.set({ reply: newer, screen })
      await h.store.accept(h.start, previewDraft())
      expect(h.send).not.toHaveBeenCalled()
      expect(h.read().text).toBe('My original draft')
      if (change !== 'settings') expect(h.read().problem).toBe(change)
    },
  )
  it('a polling result cannot authorize a different pair or erase edits', async () => {
    const h = harness()
    h.store.type('Keep this note')
    const newer = savedReply({ stateRevision: 8, text: 'Other manager' })
    h.store.observe({ reply: newer, screen: editorRead(newer) })
    await vi.advanceTimersByTimeAsync(2000)
    await h.store.submit()
    expect(h.actions.submit).not.toHaveBeenCalled()
    expect(h.send).not.toHaveBeenCalled()
    expect(h.read()).toMatchObject({
      problem: 'reply',
      text: 'Keep this note',
      base: { screen: { expectedReply: pair } },
    })
  })
  it('cannot acknowledge a second guest edit unseen while confirming the first', async () => {
    const h = harness(null)
    h.store.type('Keep my sentence')
    const next = () => ({
      reply: null,
      screen: { ...editorRead(null), replyInputVersion: crypto.randomUUID() },
    })
    const displayed = next()
    h.store.observe(displayed)
    const newer = next()
    h.set(newer)
    await h.store.reviewLatest(true, displayed.screen)
    expect(h.actions.reviewedBase).not.toHaveBeenCalled()
    expect(h.read()).toMatchObject({ problem: 'guest', text: 'Keep my sentence' })
    await vi.advanceTimersByTimeAsync(1500)
    expect(h.send).not.toHaveBeenCalled()
    h.store.observe(newer)
    await h.store.reviewLatest(true, newer.screen)
    expect(h.actions.reviewedBase).toHaveBeenCalledExactlyOnceWith(newer.screen)
    expect(h.read()).toMatchObject({ problem: 'review_only', text: 'Keep my sentence' })
  })
  it('does not accept an AI draft after withdrawal', async () => {
    const h = harness()
    h.withdraw()
    await h.store.accept(h.start, previewDraft())
    expect(h.send).not.toHaveBeenCalled()
  })
  it('keeps unsent valid typing when switching items, without retaining any private state', async () => {
    const h = harness(null)
    h.store.type('Words before the debounce')
    const leave = h.store.leave()
    expect(h.read().text).toBe('')
    await leave
    await vi.advanceTimersByTimeAsync(2000)
    expect(h.send).toHaveBeenCalledExactlyOnceWith({
      ...scope,
      expectedReply: null,
      kind: 'text',
      text: 'Words before the debounce',
      replyLanguageTag: null,
    })
    expect(h.actions.acknowledge).toHaveBeenCalledOnce()
    expect(h.current().reply).toMatchObject({
      stateRevision: 1,
      text: 'Words before the debounce',
    })
    expect(h.read().text).toBe('')
  })
  it.each([false, true])(
    'finishes a sent save on departure, then sends any newer typing against its acknowledgement (%s)',
    async (typedAgain) => {
      const h = harness()
      const wait = Promise.withResolvers<DeliveryOutcome>()
      h.send.mockReturnValueOnce(wait.promise)
      h.store.type('Version one')
      const first = h.store.flush()
      if (typedAgain) h.store.type('Version two')
      const leaving = h.store.leave()
      await vi.advanceTimersByTimeAsync(2000)
      expect(h.send).toHaveBeenCalledTimes(1)
      wait.resolve({
        status: 'saved',
        reply: savedReply({ stateRevision: 8, text: 'Version one' }),
        predecessor: 'saved',
        restoreReceipt: 'rv1.reply-restore-v1.private',
      })
      await Promise.all([leaving, first])
      expect(h.actions.acknowledge).toHaveBeenCalledTimes(typedAgain ? 2 : 1)
      if (typedAgain)
        expect(h.send).toHaveBeenLastCalledWith({
          ...scope,
          kind: 'text',
          replyLanguageTag: 'en-Latn',
          expectedReply: { ...pair, stateRevision: 8 },
          text: 'Version two',
        })
      expect(h.read().text).toBe('')
      expect(JSON.stringify(h.actions.acknowledge.mock.calls)).not.toContain('rv1.')
      expect(h.actions.submit).not.toHaveBeenCalled()
    },
  )
  it('keeps a failed save on departure from becoming an unguarded write', async () => {
    const h = harness()
    const wait = Promise.withResolvers<DeliveryOutcome>()
    h.send.mockReturnValueOnce(wait.promise)
    h.store.type('First text')
    const first = h.store.flush()
    h.store.type('Different words')
    const leaving = h.store.leave()
    wait.reject(new Error('Lost response'))
    await Promise.all([first, leaving])
    expect(h.actions.acknowledge).not.toHaveBeenCalled()
    expect(h.actions.reread).toHaveBeenCalledOnce()
    expect(h.send).toHaveBeenCalledTimes(1)
  })
  it('never flushes after loss of access, conflict, failed adoption or invalid words', async () => {
    for (const mode of ['access', 'conflict', 'failed', 'invalid']) {
      const h = harness()
      if (mode === 'failed') {
        h.send.mockRejectedValueOnce(Error('unknown'))
        await h.store.accept(h.start, previewDraft())
        h.send.mockClear()
      } else {
        h.store.type(mode === 'invalid' ? '🔔'.repeat(2100) : 'Do not send')
        if (mode === 'access') h.store.clear()
        if (mode === 'conflict') h.store.observe(null)
      }
      await h.store.leave()
      await vi.advanceTimersByTimeAsync(1000)
      expect(h.send).not.toHaveBeenCalled()
    }
  })
  it.each([true, false])(
    'compares a refetch during a save against its actual acknowledgement (%s)',
    async (same) => {
      const h = harness()
      const wait = Promise.withResolvers<DeliveryOutcome>()
      h.send.mockReturnValueOnce(wait.promise)
      h.store.type('My new reply')
      const first = h.store.flush()
      const saved = savedReply({ stateRevision: 8, text: 'My new reply' })
      const seen = same ? saved : savedReply({ stateRevision: 9, text: 'Their revision' })
      h.store.observe({ screen: editorRead(seen), reply: seen })
      h.store.type('My next thought')
      wait.resolve({
        status: 'saved',
        reply: saved,
        restoreReceipt: null,
        predecessor: 'saved',
      })
      await first
      expect(h.read()).toMatchObject({
        problem: same ? null : 'reply',
        text: 'My next thought',
        dirty: true,
      })
      if (same)
        expect(h.read().base.reply).toMatchObject({
          stateRevision: 8,
          text: 'My new reply',
        })
      await vi.advanceTimersByTimeAsync(1500)
      expect(h.send).toHaveBeenCalledTimes(same ? 2 : 1)
    },
  )
  it('explains a changed setting on Submit without referring to a preview', async () => {
    const h = harness()
    const current = h.current()
    h.set({ ...current, screen: { ...current.screen, voiceVersion: '4'.repeat(64) } })
    expect(await h.store.submit()).toBe(false)
    expect(h.actions.submit).not.toHaveBeenCalled()
    expect(h.read().problem).toBe('submit')
  })
  it('never sends a pending timer or acknowledges a late save into a departed editor', async () => {
    const h = harness()
    h.store.type('Held locally')
    h.store.dispose()
    await vi.advanceTimersByTimeAsync(5000)
    expect(h.send).not.toHaveBeenCalled()
    expect(h.read().text).toBe('')
    const late = harness()
    const waiting = Promise.withResolvers<DeliveryOutcome>()
    late.send.mockReturnValueOnce(waiting.promise)
    const action = late.store.accept(late.start, previewDraft())
    await vi.advanceTimersByTimeAsync(0)
    late.store.dispose()
    waiting.resolve({
      status: 'saved',
      reply: savedReply({
        origin: 'provider',
        aiGenerated: true,
        text: previewDraft().text,
        stateRevision: 8,
      }),
      predecessor: 'saved',
      restoreReceipt: null,
    })
    await action
    expect(late.actions.acknowledge).not.toHaveBeenCalled()
    expect(late.read().text).toBe('')
  })
})
