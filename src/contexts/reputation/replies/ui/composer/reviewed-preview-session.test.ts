import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest'
import type {
  DraftCommand,
  DraftControl,
  DraftEvent,
  DraftResult,
  DraftStart,
} from '#/shared/reply/draft-session'
import { editorRead, previewDraft, savedReply } from './reviewed-editor-fixtures'
import { createPreviewSession } from './reviewed-preview-session'
import type { ReplyEditorDetails } from '../../reply-editor-inputs.contracts'

function testSession(ordinary = false) {
  const calls: DraftCommand[] = []
  const events = new Map<number, (value: DraftEvent, final?: boolean) => void>()
  const control = (input: DraftCommand, state: DraftControl['state']): DraftControl => ({
    nonce: input.nonce,
    generation: input.generation,
    status: 'control',
    state,
  })
  const measure = vi.fn()
  const respond = vi.fn(async (_c: DraftCommand): Promise<DraftResult> => previewDraft())
  const session = createPreviewSession({
    measure,
    ordinary: async (command) => {
      calls.push(command)
      return respond(command)
    },
    transport: async (command) => {
      calls.push(command)
      let sequence = 0
      return new Response(
        new ReadableStream({
          start(controller) {
            function send(event: DraftEvent, final = false) {
              try {
                controller.enqueue(
                  new TextEncoder().encode(
                    JSON.stringify({ v: 3, event, sequence: ++sequence }) + '\n',
                  ),
                )
                if (final) controller.close()
              } catch {
                /* cancellation retired this reader */
              }
            }
            if (command.kind === 'start' || command.kind === 'reattach') {
              events.set(command.generation, send)
              send(control(command, 'attached'))
            } else
              send(
                control(
                  command,
                  command.kind === 'detach'
                    ? 'detached'
                    : command.kind === 'promote'
                      ? 'promoted'
                      : 'in_progress',
                ),
                true,
              )
          },
        }),
        {
          headers: {
            'Content-Type': 'application/x-ndjson; charset=utf-8',
            'Cache-Control': 'private, no-store, max-age=0',
          },
        },
      )
    },
    useStream: !ordinary,
  })
  const begin = async (screen = editorRead(), canDraft = true) => {
    session.observe(screen, canDraft)
    session.request({})
    await vi.advanceTimersByTimeAsync(0)
    return calls[0] as DraftStart
  }
  return {
    session,
    calls,
    events,
    measure,
    respond,
    control,
    begin,
    result: session.read,
  }
}
beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())
describe('one preview per reviewed draft intent', () => {
  it('requires a new full dwell after a visible written notice is hidden', async () => {
    const h = testSession()
    h.session.observe(editorRead(), true)
    h.session.setDraftNoticeVisibility(() => true)
    await vi.advanceTimersByTimeAsync(1500)
    h.session.setDraftNoticeVisibility(null)
    await vi.advanceTimersByTimeAsync(2000)
    expect(h.calls).toEqual([])

    h.session.setDraftNoticeVisibility(() => true)
    await vi.advanceTimersByTimeAsync(1999)
    expect(h.calls).toEqual([])
    await vi.advanceTimersByTimeAsync(1)
    expect(h.calls[0]).toMatchObject({ preparation: 'automatic', kind: 'start' })
  })

  it.each(['rating', 'short_phrase'] as const)(
    'keeps the existing local prewarm for %s without a written notice',
    async (route) => {
      const h = testSession()
      h.session.observe(editorRead(null, { route }), true)
      await vi.advanceTimersByTimeAsync(2000)
      expect(h.calls[0]).toMatchObject({ preparation: 'automatic', kind: 'start' })
    },
  )

  it('only prepares a written reply while its notice is visible', async () => {
    const h = testSession()
    h.session.observe(editorRead(), true)
    await vi.advanceTimersByTimeAsync(2000)
    expect(h.calls).toEqual([])

    let visible = true
    h.session.setDraftNoticeVisibility(() => visible)
    await vi.advanceTimersByTimeAsync(1999)
    visible = false
    await vi.advanceTimersByTimeAsync(1)
    expect(h.calls).toEqual([])

    visible = true
    h.session.setDraftNoticeVisibility(() => visible)
    await vi.advanceTimersByTimeAsync(2000)
    expect(h.calls[0]).toMatchObject({ preparation: 'automatic', kind: 'start' })
  })

  it('prepares after two seconds, promotes once, and counts the visible suggestion only once', async () => {
    const h = testSession()
    h.session.setDraftNoticeVisibility(() => true)
    h.session.observe(editorRead(), true)
    await vi.advanceTimersByTimeAsync(1999)
    expect(h.calls).toEqual([])
    await vi.advanceTimersByTimeAsync(1)
    expect(h.calls[0]).toMatchObject({
      preparation: 'automatic',
      kind: 'start',
      target: { kind: 'review_language' },
    })
    expect(h.result().visible).toBe(false)
    h.session.request({})
    h.session.request({})
    await vi.advanceTimersByTimeAsync(0)
    expect(h.calls).toEqual([h.calls[0], { ...h.calls[0], kind: 'promote' }])
    h.events.get(1)!(previewDraft(), true)
    await vi.advanceTimersByTimeAsync(0)
    expect(h.result()).toMatchObject({
      visible: true,
      phase: 'ready',
      preview: previewDraft(),
    })
    expect(h.measure).toHaveBeenCalledExactlyOnceWith({
      version: 'v3',
      requestKey: h.calls[0]!.requestKey,
      event: 'shown',
    })
    expect(h.session.history()).toEqual([
      expect.objectContaining({
        joined: true,
        outcome: 'delivered_writer',
        route: 'written',
        shown: true,
      }),
    ])
    h.session.accepted()
    h.session.dispose()
    expect(h.measure).toHaveBeenCalledTimes(1)
    expect(h.session.history()).toEqual([])
  })
  it('does not prepare an existing reply or manually routed input', async () => {
    for (const editor of [
      editorRead(savedReply()),
      editorRead(null, { route: 'manual' }),
    ]) {
      const h = testSession()
      h.session.observe(editor, true)
      await vi.advanceTimersByTimeAsync(3000)
      expect(h.calls).toEqual([])
    }
  })
  it.each(['rating', 'short_phrase'] as const)(
    'allows an explicit %s with AI off and never measures it as a writer',
    async (route) => {
      const h = testSession()
      const screen = editorRead(null, { route })
      h.session.observe(screen, false)
      await vi.advanceTimersByTimeAsync(5000)
      expect(h.calls).toEqual([])
      h.session.request({})
      h.events.get(1)!(
        {
          ...previewDraft(true),
          status: 'local_preview',
          reason: route,
          scenario: route === 'rating' ? 'stars_4_5' : 'praise',
          guestLanguage: route === 'rating' ? null : 'en-Latn',
        },
        true,
      )
      await vi.advanceTimersByTimeAsync(0)
      expect(h.result().phase).toBe('ready')
      h.session.dismiss()
      expect(h.session.history()).toMatchObject([
        { route, outcome: 'delivered_local', shown: true, dismissed: true },
      ])
      expect(h.session.detectedLanguage(screen.replyInputVersion)).toBeNull()
      expect(h.calls).toHaveLength(1)
      expect(h.measure).not.toHaveBeenCalled()
    },
  )
  it.each([
    { replyInputVersion: crypto.randomUUID() },
    { voiceVersion: '5'.repeat(64) },
    { catalogueVersion: '9'.repeat(64) },
    { profileVersion: '6'.repeat(64) },
  ])('detaches an obsolete subscriber and drops late data %#', async (change) => {
    const h = testSession()
    const start = await h.begin()
    h.session.observe(editorRead(null, change), true)
    h.events.get(1)!(previewDraft(), true)
    await vi.advanceTimersByTimeAsync(0)
    expect(h.calls).toEqual([start, { ...start, kind: 'detach' }])
    expect(h.result().preview).toBeNull()
    expect(h.measure).not.toHaveBeenCalled()
  })
  it('cancels the visible channel before a late writer can deliver', async () => {
    const h = testSession()
    await h.begin()
    h.session.dismiss()
    h.events.get(1)!(previewDraft(), true)
    await vi.advanceTimersByTimeAsync(0)
    expect(h.result().phase).toBe('idle')
    expect(h.calls.map((c) => c.kind)).toEqual(['start', 'detach'])
    expect(h.session.history()[0]?.outcome).toBe('cancelled')
  })
  it('offers position zero only by a specific click and never records a fallback as a writer', async () => {
    const h = testSession()
    const start = await h.begin()
    h.events.get(1)!(h.control(start, 'template_available'))
    await vi.advanceTimersByTimeAsync(0)
    expect(h.calls).toHaveLength(1)
    expect(h.result().phase).toBe('choice')
    h.session.choose()
    h.session.choose()
    await vi.advanceTimersByTimeAsync(0)
    expect(h.calls).toEqual([start, { ...start, kind: 'choose_template', position: 0 }])
    h.events.get(1)!(
      { ...previewDraft(true), status: 'local_preview', reason: 'explicit_template' },
      true,
    )
    await vi.advanceTimersByTimeAsync(0)
    expect(h.result().preview?.status).toBe('local_preview')
    expect(h.measure).not.toHaveBeenCalled()
  })
  it('a stale voice or lost authority hides the visible preview, and regrant never restores it', async () => {
    const h = testSession()
    await h.begin()
    h.events.get(1)!(previewDraft(), true)
    await vi.advanceTimersByTimeAsync(0)
    expect(h.result().phase).toBe('ready')
    h.session.observe(editorRead(), false)
    h.session.observe(editorRead(), true)
    expect(h.result().preview).toBeNull()
    expect(h.measure.mock.calls.map(([e]) => e.event)).toEqual(['shown', 'superseded'])
  })
  it('cannot keep a preview beyond its deadline and never logs words, ids of other actors or credentials', async () => {
    const h = testSession()
    await h.begin()
    const preview = previewDraft()
    h.events.get(1)!(preview, true)
    await vi.advanceTimersByTimeAsync(60000)
    expect(h.result()).toMatchObject({ preview: null, reason: 'expired' })
    const log = JSON.stringify(h.session.history())
    for (const secret of [
      preview.text,
      preview.credential,
      preview.replyInputVersion,
      preview.scenario,
      preview.voiceVersion,
    ])
      expect(log).not.toContain(secret)
  })
  it('counts explicit local wording once under the original failed writer request', async () => {
    const h = testSession(true)
    h.respond
      .mockImplementationOnce(async (c) => h.control(c, 'template_available'))
      .mockResolvedValueOnce({
        ...previewDraft(true),
        status: 'local_preview',
        reason: 'explicit_template',
      })
    const start = await h.begin()
    h.session.choose()
    await vi.advanceTimersByTimeAsync(0)
    expect(h.session.history()).toMatchObject([
      {
        requestKey: start.requestKey,
        route: 'explicit_template',
        shown: true,
        outcome: 'delivered_local',
      },
    ])
    expect(h.measure).not.toHaveBeenCalled()
  })
  it('keeps cancellation separate from an unavailable request before a delivery', async () => {
    const h = testSession(true)
    h.respond.mockResolvedValueOnce({ status: 'cancelled', reason: 'cancelled' })
    await h.begin()
    expect(h.session.history()).toMatchObject([{ shown: false, outcome: 'cancelled' }])
  })
  it('carries the same exact request on an ordinary template choice and rejects stale versions', async () => {
    const h = testSession(true)
    h.respond
      .mockImplementationOnce(async (c) => h.control(c, 'template_available'))
      .mockResolvedValueOnce({
        ...previewDraft(true),
        status: 'local_preview',
        reason: 'explicit_template',
        profileVersion: '6'.repeat(64),
      })
    const start = await h.begin()
    expect(h.result().phase).toBe('choice')
    h.session.choose()
    await vi.advanceTimersByTimeAsync(0)
    expect(h.calls).toEqual([
      start,
      { ...start, kind: 'choose_template', position: 0 },
      { ...start, kind: 'detach' },
    ])
    expect(h.result()).toMatchObject({ phase: 'failed', preview: null })
  })
  it('rejects unsolicited routing and private results on the ordinary path', async () => {
    for (const preview of [
      previewDraft(true),
      { ...previewDraft(), topic: 'secret' },
      { ...previewDraft(), languageTag: 'bg-Cyrl' },
    ]) {
      const h = testSession(true)
      h.respond.mockResolvedValueOnce(preview)
      await h.begin()
      expect(h.result().preview).toBeNull()
    }
  })
  it('reattaches a dropped stream under the same key and the next generation only', async () => {
    const h = testSession()
    const first = await h.begin()
    h.events.get(1)!({ status: 'progress', step: 'writing' }, true)
    await vi.advanceTimersByTimeAsync(0)
    expect(h.result().phase).toBe('disconnected')
    h.session.reconnect()
    h.session.reconnect()
    expect(h.calls).toEqual([first, { ...first, kind: 'reattach', generation: 2 }])
    h.events.get(2)!(previewDraft(), true)
    await vi.advanceTimersByTimeAsync(0)
    expect(h.result().phase).toBe('ready')
    expect(h.session.history()).toHaveLength(1)
  })
  it('lets an abandoned attachment expire without starting a replacement', async () => {
    const h = testSession()
    await h.begin()
    h.events.get(1)!({ status: 'progress', step: 'reading' }, true)
    await vi.advanceTimersByTimeAsync(4000)
    h.session.reconnect()
    expect(h.result().phase).toBe('failed')
    expect(h.calls.filter((c) => c.kind === 'start')).toHaveLength(1)
    expect(h.calls.some((c) => c.kind === 'reattach')).toBe(false)
  })
  it('never sends a pending timer under changed guest or settings versions', async () => {
    const h = testSession()
    h.session.observe(editorRead(), true)
    await vi.advanceTimersByTimeAsync(1900)
    h.session.observe(editorRead(null, { replyInputVersion: crypto.randomUUID() }), true)
    await vi.advanceTimersByTimeAsync(3000)
    expect(h.calls).toHaveLength(0)
  })
  it('changes wording under a new key and never reuses a grant for another target', async () => {
    const h = testSession(true)
    const start = await h.begin()
    h.respond.mockResolvedValueOnce({
      ...previewDraft(),
      target: { kind: 'property_default' },
      languageTag: 'bg-Cyrl',
    })
    h.session.request({ trigger: 'language', target: { kind: 'property_default' } })
    await vi.advanceTimersByTimeAsync(0)
    expect(h.calls[1]).toMatchObject({
      preparation: 'explicit',
      trigger: 'language',
      targetTag: 'bg-Cyrl',
    })
    expect(h.calls[1]!.requestKey).not.toBe(start.requestKey)
    expect(h.result().phase).toBe('ready')
  })
  it('keeps verified detection across later choices, never deriving it from a property or an obsolete input', async () => {
    const h = testSession(true)
    const current = editorRead(null, { guestLanguage: null })
    const input = current.replyInputVersion
    h.session.observe(current, true)
    h.respond.mockResolvedValueOnce({
      ...previewDraft(),
      target: { kind: 'property_default' },
      languageTag: 'bg-Cyrl',
      guestLanguage: null,
    })
    h.session.request({ target: { kind: 'property_default' } })
    await vi.advanceTimersByTimeAsync(0)
    expect(h.session.detectedLanguage(input)).toBeNull()
    h.session.request({ target: { kind: 'review_language' } })
    await vi.advanceTimersByTimeAsync(0)
    expect(h.session.detectedLanguage(input)).toBe('en-Latn')
    h.respond.mockResolvedValueOnce({
      ...previewDraft(),
      target: { kind: 'property_default' },
      languageTag: 'bg-Cyrl',
      guestLanguage: null,
    })
    h.session.request({ target: { kind: 'property_default' } })
    await vi.advanceTimersByTimeAsync(0)
    expect(h.result().preview?.languageTag).toBe('bg-Cyrl')
    expect(h.session.detectedLanguage(input)).toBe('en-Latn')
    h.session.observe({ ...current, replyInputVersion: crypto.randomUUID() }, true)
    expect(h.session.detectedLanguage(input)).toBeNull()
    h.session.dispose()
  })
  it('uses the acknowledged body language for Shorter only on the offered pair', async () => {
    const h = testSession()
    const screen = editorRead(savedReply())
    h.session.observe(screen, true)
    h.session.request({ trigger: 'shorter', targetTag: 'en-Latn' })
    expect(h.calls).toEqual([])
    const next: ReplyEditorDetails = {
      ...screen,
      action: { ...screen.action!, shorter: true, shorterTarget: 'review_language' },
    }
    h.session.observe(next, true)
    h.session.request({
      trigger: 'shorter',
      target: { kind: 'property_default' },
      targetTag: 'bg-Cyrl',
    })
    expect(h.calls).toEqual([])
    h.session.request({ trigger: 'shorter', targetTag: 'en-Latn' })
    expect(h.calls[0]).toMatchObject({
      trigger: 'shorter',
      targetTag: 'en-Latn',
      expectedReply: screen.expectedReply,
    })
    h.session.observe(
      { ...next, action: { ...next.action!, shorterTarget: 'property_default' } },
      true,
    )
    expect(h.result().request).toBeNull()
  })
})
