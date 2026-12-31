// The reply composer controller over the real autosave coordinator and the real
// reply commands (`useReplyActions`, with its revision fence) under a real
// QueryClient. Only the HTTP edge and the AI assist are faked, and the timers.

import { describe, expect, it, vi } from 'vitest'
import { createDraftRevisionFence, type DraftEditBase } from '../contracts'
import type { InboxItemDetailResult } from '#/contexts/reputation/public-api'
import { installInboxCacheHarness } from '#/contexts/reputation/inbox/ui/page/inbox-cache-test-harness'
import {
  createReplyComposerController,
  type ReplyAiPort,
} from './reply-composer-controller'
import type { ReplyComposerInput } from '#/contexts/reputation/replies/ui/composer/reply-suggestion-contract'
import { useReplyActions } from '#/components/inbox/use-reply-actions'
import { AUTO_DETECT_REVIEW_LANGUAGE } from '#/contexts/reputation/replies/ui/composer/reply-language-options'

vi.mock('@tanstack/react-router', () => ({
  useRouter: () => ({ navigate: vi.fn() }),
  createSerializationAdapter: (adapter: unknown) => adapter,
}))

vi.mock('sonner', () => ({
  toast: { error: vi.fn(), info: vi.fn(), success: vi.fn() },
}))

const DELETED = { success: true, restarted: null }
const replyServer = vi.hoisted(() => ({
  draftReplyFn: vi.fn(),
  submitReplyFn: vi.fn(),
  approveReplyFn: vi.fn(),
  rejectReplyFn: vi.fn(),
  deleteReplyFn: vi.fn(),
  retryPublishFn: vi.fn(),
  checkReplyPublicationFn: vi.fn(),
  editPublishedReplyFn: vi.fn(),
  listReplyTemplatesFn: vi.fn(),
  loadReplyTemplateFn: vi.fn(),
}))
vi.mock('#/contexts/reputation/server/reply', () => replyServer)
vi.mock('#/contexts/reputation/server/reply-templates', () => replyServer)

const REVIEW_ID = 'review-1'
const SAVED_TEXT = 'Thank you for staying.'
const DEBOUNCE_MS = 700

const pane = installInboxCacheHarness()

const savedReply = {
  id: 'reply-1',
  reviewId: REVIEW_ID,
  status: 'draft',
  text: SAVED_TEXT,
  stateRevision: 1,
} as unknown as NonNullable<InboxItemDetailResult['reply']>

type DraftCall = Readonly<{
  text: string
  replyLanguageTag?: string
  provenanceToken?: string
}>

/**
 * The saved draft as `store.server.ts` `compareDraft` keeps it: an ordinary
 * save of the same trimmed words may not change their language tag (the save
 * is refused), an omitted tag keeps the stored one, and an authenticated
 * acceptance (`provenanceToken`) is a selection that may. `loseNextAck` commits
 * the next write and then fails its answer, as a dropped response does.
 */
function serverDraft(initial: Readonly<{ text: string; tag: string | null }>) {
  const model = { held: initial, loseNextAck: false, refusals: 0 }
  let revision = 1
  replyServer.draftReplyFn.mockImplementation(async ({ data }: { data: DraftCall }) => {
    const sameWords = data.text.trim() === model.held.text.trim()
    const retags =
      data.replyLanguageTag !== undefined && data.replyLanguageTag !== model.held.tag
    if (!data.provenanceToken && sameWords && retags) {
      model.refusals += 1
      throw new Error('The draft changed elsewhere.')
    }
    model.held = { text: data.text, tag: data.replyLanguageTag ?? model.held.tag }
    if (model.loseNextAck) {
      model.loseNextAck = false
      throw new TypeError('Failed to fetch')
    }
    return { ...savedReply, text: data.text, stateRevision: ++revision }
  })
  return model
}

/** A controller wired as the composer is: real commands, a recording AI port. */
function openComposer(
  overrides: Partial<ReplyComposerInput> = {},
  restoredText?: string,
  resumeBase?: DraftEditBase,
) {
  const server = serverDraft({
    text: overrides.initialText ?? SAVED_TEXT,
    tag:
      'initialLanguageTag' in overrides
        ? (overrides.initialLanguageTag ?? null)
        : 'en-Latn',
  })
  replyServer.submitReplyFn.mockResolvedValue({ ...savedReply, status: 'pending' })
  replyServer.deleteReplyFn.mockResolvedValue(DELETED)
  const actions = pane.renderHooks(() =>
    useReplyActions({
      reviewId: REVIEW_ID,
      reply: savedReply,
      resumeBase,
      onReplyChanged: () => {},
    }),
  )
  const input: ReplyComposerInput = {
    initialText: SAVED_TEXT,
    initialLanguageTag: 'en-Latn',
    initialAiGenerated: false,
    propertyLanguage: 'en-Latn',
    reviewLanguage: 'en-Latn',
    reviewLanguageReadiness: 'detectable',
    onSaveDraft: actions.saveDraft,
    onSubmit: actions.submitReply,
    ...overrides,
  }
  const controller = createReplyComposerController(
    input,
    restoredText
      ? { text: restoredText, selectedLanguage: input.initialLanguageTag }
      : undefined,
    resumeBase,
  )
  const calls: string[] = []
  const request = vi.fn<ReplyAiPort['request']>(async () => undefined)
  controller.bind({
    ai: {
      dismiss: (explicit) => calls.push(`dismiss(${String(explicit)})`),
      replyEdited: () => calls.push('replyEdited'),
      restoreMeasurement: () => calls.push('restoreMeasurement'),
      request,
    },
    clearLoadedTemplateMessage: () => calls.push('clearLoaded'),
  })
  const disconnect = controller.connect()
  return { actions, controller, calls, request, disconnect, server }
}

const draftCalls = () =>
  (replyServer.draftReplyFn.mock.calls as Array<[{ data: DraftCall }]>).map(
    ([call]) => call.data,
  )
const savedTexts = () => draftCalls().map((call) => call.text)

describe('recovery after a detail refresh failed', () => {
  it('adopts a saved template and can undo back to the recovered words', async () => {
    const { controller } = openComposer({}, 'Restored words')
    const template = { text: 'Template words', languageTag: 'en-Latn' }
    controller.serverDraftUnknown()
    controller.acceptTemplateDraft(template)
    controller.adopt(template, 'library_template', {
      templateId: 'builtin:thanks',
      title: 'Thanks',
    })
    expect(controller.getSnapshot().autosave.status).toBe('saved')
    expect(controller.getSnapshot().draft.text).toBe(template.text)
    await controller.retrySave()
    expect(savedTexts()).toEqual([])
    controller.undo()
    expect(controller.getSnapshot().draft.text).toBe('Restored words')
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS)
    expect(savedTexts()).toEqual(['Restored words'])
  })

  it('offers an explicit retry of valid restored words, without submitting or writing automatically', async () => {
    const text = 'Thanks for your feedback. We will follow up.'
    const { controller } = openComposer({}, text)
    expect(controller.getSnapshot().autosave.status).toBe('error')
    expect(savedTexts()).toEqual([])
    await controller.retrySave()
    expect(savedTexts()).toEqual([text])
    expect(controller.getSnapshot().autosave.status).toBe('saved')
    expect(replyServer.submitReplyFn).not.toHaveBeenCalled()
  })

  it.each(['Restored words', 'x'.repeat(5000)])(
    'saves the original wording again before submitting after a recovery (%#)',
    async (recovered) => {
      const { controller } = openComposer({}, recovered)
      controller.typeText(SAVED_TEXT)
      await controller.submit()
      expect(savedTexts()).toEqual([SAVED_TEXT])
      expect(replyServer.submitReplyFn).toHaveBeenCalledOnce()
    },
  )

  it.each(['token-1', null])(
    'retries only the visible text after a failed suggestion with token %s',
    async (token) => {
      const { controller } = openComposer()
      const suggestion = { text: 'Suggested reply', languageTag: 'en-Latn' }
      replyServer.draftReplyFn.mockRejectedValueOnce(new TypeError('offline'))
      await expect(controller.acceptAiDraft(suggestion, token)).rejects.toThrow(
        token ? 'AI draft save failed' : 'Draft autosave failed',
      )
      controller.dismissSuggestion()
      expect(controller.getSnapshot().draft.text).toBe(SAVED_TEXT)
      await controller.retrySave()
      expect(savedTexts()).toEqual([suggestion.text, SAVED_TEXT])
      expect(controller.getSnapshot().autosave.status).toBe('saved')
    },
  )

  it('keeps restored words unsaved until the draft is eligible', async () => {
    const text = 'x'.repeat(5000)
    const { controller } = openComposer({}, text)
    expect(controller.getSnapshot().draft.text).toBe(text)
    expect(controller.getSnapshot().autosave.status).toBe('unsaved')
    await controller.retrySave()
    expect(savedTexts()).toEqual([])
  })
})

describe('typing', () => {
  it('retires the preview, tells the stream, then moves the revision, once per edit', () => {
    const { controller, calls } = openComposer()

    controller.typeText('Thank you for staying with us.')
    expect(calls).toEqual(['dismiss(false)', 'replyEdited', 'clearLoaded'])
    expect(controller.revision.current).toBe(1)

    controller.typeText('Thank you for staying with us!')
    expect(controller.revision.current).toBe(2)
  })

  it('saves the text once after the pause and reports Saved', async () => {
    const { controller } = openComposer()

    controller.typeText('Thank you')
    controller.typeText('Thank you for staying with us.')
    expect(controller.getSnapshot().autosave.status).toBe('pending')
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS)

    expect(savedTexts()).toEqual(['Thank you for staying with us.'])
    expect(controller.getSnapshot().autosave.status).toBe('saved')
  })
})

describe('undo', () => {
  it('puts back the draft before an adoption, with its provenance, and bumps the revision', () => {
    const { controller, calls } = openComposer()
    controller.adopt({ text: 'Dear guest', languageTag: 'en-Latn' }, 'personalized')
    expect(controller.getSnapshot().history).toHaveLength(1)
    calls.length = 0

    controller.undo()

    const state = controller.getSnapshot()
    expect(state.draft.text).toBe(SAVED_TEXT)
    expect(state.hasAiDraft).toBe(false)
    expect(state.adoption).toBeNull()
    expect(state.history).toHaveLength(0)
    expect(calls).toEqual([
      'restoreMeasurement',
      'dismiss(false)',
      'replyEdited',
      'clearLoaded',
    ])
    expect(controller.revision.current).toBe(2)
  })

  it('does nothing without history', () => {
    const { controller, calls } = openComposer()

    controller.undo()

    expect(calls).toEqual([])
    expect(controller.revision.current).toBe(0)
  })
})

describe('adopting', () => {
  it('saves an AI draft with its provenance token and adopts it without retiring the preview', async () => {
    const { controller, calls } = openComposer()
    const draft = { text: 'Dear guest, thank you.', languageTag: 'en-Latn' }

    await controller.acceptAiDraft(draft, 'token-1')
    controller.adopt(draft, 'personalized')

    expect(replyServer.draftReplyFn.mock.calls[0]?.[0].data).toMatchObject({
      text: draft.text,
      provenanceToken: 'token-1',
    })
    expect(controller.getSnapshot()).toMatchObject({
      draft,
      hasAiDraft: true,
      adoption: { kind: 'personalized' },
    })
    expect(calls).toEqual([])
    expect(controller.revision.current).toBe(1)
  })

  it('saves an AI draft that has no token as an ordinary save', async () => {
    const { controller } = openComposer()
    const draft = { text: 'Dear guest, thank you.', languageTag: 'en-Latn' }

    await controller.acceptAiDraft(draft, null)

    expect(replyServer.draftReplyFn.mock.calls[0]?.[0].data).not.toHaveProperty(
      'provenanceToken',
    )
    expect(savedTexts()).toEqual([draft.text])
  })

  it('installs the acknowledged template as the saved draft without a second write', async () => {
    const { controller } = openComposer()
    const draft = { text: 'We appreciate your feedback.', languageTag: 'en-Latn' }

    controller.serverDraftUnknown()
    controller.adopt(draft, 'library_template', {
      templateId: 'builtin:thanks',
      title: 'Thanks',
    })
    expect(controller.getSnapshot().draft).toEqual(draft)
    expect(savedTexts()).toEqual([])
    controller.acceptTemplateDraft(draft)
    controller.blur()
    await pane.settle()
    expect(savedTexts()).toEqual([])
    expect(controller.getSnapshot().autosave.status).toBe('saved')
    expect(controller.getSnapshot().adoption).toMatchObject({
      kind: 'library_template',
      template: { templateId: 'builtin:thanks' },
    })
  })
})

describe('submit', () => {
  it.each(['same', 'recovered'])(
    'cancels Submit when typing continues in the %s editor during its save',
    async (editor) => {
      const base = {
        revision: { id: savedReply.id, stateRevision: 1 },
        fence: createDraftRevisionFence(REVIEW_ID),
        editor: 0,
      }
      const original = openComposer({}, undefined, base)
      const first = Promise.withResolvers<unknown>()
      replyServer.draftReplyFn.mockReturnValueOnce(first.promise)
      original.controller.typeText('Earlier wording.')
      const submitting = original.controller.submit()
      await pane.settle()
      expect(savedTexts()).toEqual(['Earlier wording.'])
      let { controller } = original
      if (editor === 'recovered') {
        original.disconnect()
        controller = openComposer({}, 'Earlier wording.', {
          ...base,
          editor: 1,
        }).controller
      }
      controller.typeText('Updated during save.')
      first.resolve({ ...savedReply, text: 'Earlier wording.', stateRevision: 2 })
      await submitting
      expect(replyServer.submitReplyFn).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(DEBOUNCE_MS)
      expect(savedTexts()).toEqual(['Earlier wording.', 'Updated during save.'])
      expect(draftCalls()[1]).toMatchObject({
        expectedReply: { id: savedReply.id, stateRevision: 2 },
      })
    },
  )
  it('identifies the draft on screen even when submitting without editing', async () => {
    const { controller } = openComposer()
    await controller.submit()
    expect(savedTexts()).toEqual([])
    expect(replyServer.submitReplyFn).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          expectedReply: { id: savedReply.id, stateRevision: 1 },
        }),
      }),
    )
  })

  it.each(['typing', 'failed exit save', 'successful exit save'])(
    'submits only the requested words after an interrupted save (%s)',
    async (interruption) => {
      const { controller, disconnect } = openComposer()
      const first = Promise.withResolvers<unknown>()
      replyServer.draftReplyFn.mockReturnValueOnce(first.promise)
      controller.typeText('Earlier wording.')
      await vi.advanceTimersByTimeAsync(DEBOUNCE_MS)
      const requested = 'The wording I want to submit.'
      controller.typeText(requested)
      const submitted = controller.submit()
      const exit = Promise.withResolvers<unknown>()
      if (interruption === 'typing') controller.typeText('My latest edit.')
      else {
        if (interruption === 'failed exit save')
          replyServer.draftReplyFn.mockRejectedValueOnce(new TypeError('offline'))
        else replyServer.draftReplyFn.mockReturnValueOnce(exit.promise)
        disconnect()
      }
      first.resolve({ ...savedReply, text: 'Earlier wording.', stateRevision: 2 })
      if (interruption === 'successful exit save') {
        await pane.settle()
        expect(replyServer.submitReplyFn).not.toHaveBeenCalled()
        exit.resolve({ ...savedReply, text: requested, stateRevision: 3 })
      }
      await submitted
      if (interruption === 'successful exit save') {
        expect(savedTexts()).toEqual(['Earlier wording.', requested])
        expect(replyServer.submitReplyFn).toHaveBeenCalledOnce()
        expect(replyServer.submitReplyFn.mock.calls[0]?.[0]).toMatchObject({
          data: { expectedReply: { id: savedReply.id, stateRevision: 3 } },
        })
      } else {
        expect(replyServer.submitReplyFn).not.toHaveBeenCalled()
      }
      if (interruption === 'typing') {
        await vi.advanceTimersByTimeAsync(DEBOUNCE_MS)
        expect(savedTexts()).toEqual(['Earlier wording.', 'My latest edit.'])
      }
    },
  )

  it('saves the typed text first and submits once, with that draft', async () => {
    const { controller } = openComposer()

    controller.typeText('Thanks for the kind words.')
    await controller.submit()

    expect(savedTexts()).toEqual(['Thanks for the kind words.'])
    expect(replyServer.submitReplyFn).toHaveBeenCalledTimes(1)
    expect(replyServer.submitReplyFn.mock.calls[0]?.[0]).toMatchObject({
      data: { expectedReply: { id: savedReply.id, stateRevision: 2 } },
    })
  })

  it('waits for a save in flight and does not save the same text twice', async () => {
    const { controller } = openComposer()
    const inFlight = Promise.withResolvers<unknown>()
    replyServer.draftReplyFn.mockReturnValueOnce(inFlight.promise)
    controller.typeText('Thanks for the kind words.')
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS)

    const submitted = controller.submit()
    await pane.settle()
    expect(replyServer.submitReplyFn).not.toHaveBeenCalled()
    inFlight.resolve({
      ...savedReply,
      text: 'Thanks for the kind words.',
      stateRevision: 9,
    })
    await submitted

    expect(savedTexts()).toEqual(['Thanks for the kind words.'])
    expect(replyServer.submitReplyFn).toHaveBeenCalledTimes(1)
  })

  it('does not submit after a failed save, and says so in the autosave state', async () => {
    const { controller } = openComposer()
    replyServer.draftReplyFn.mockRejectedValue(new TypeError('Failed to fetch'))

    controller.typeText('Thanks for the kind words.')
    await controller.submit()

    expect(replyServer.submitReplyFn).not.toHaveBeenCalled()
    expect(controller.getSnapshot().autosave.status).toBe('error')
  })
})

describe('blur and language', () => {
  it('flushes a valid draft on blur', async () => {
    const { controller } = openComposer()

    controller.typeText('Thanks for the kind words.')
    controller.blur()
    await pane.settle()

    expect(savedTexts()).toEqual(['Thanks for the kind words.'])
  })

  it('commits a language without telling the stream and returns the scope', async () => {
    const { controller, calls } = openComposer({ propertyLanguage: 'bg-Cyrl' })

    const scope = controller.updateLanguage('en-Latn')
    await pane.settle()

    expect(calls).toEqual(['dismiss(false)', 'clearLoaded'])
    expect(scope.draft.languageTag).toBe('en-Latn')
    expect(controller.getSnapshot().selectedLanguage).toBe('en-Latn')
    expect(controller.revision.current).toBe(1)
  })

  it('asks for a regenerate in the other language without committing it', async () => {
    const { controller, request } = openComposer()

    await controller.regenerateIn('tr-Latn')

    expect(request.mock.calls[0]?.[2]?.draft.languageTag).toBe('tr-Latn')
    expect(controller.getSnapshot().draft.languageTag).toBe('en-Latn')
  })
})

describe('navigation teardown', () => {
  it('sends text typed inside the pause when the composer unmounts', async () => {
    const { controller, disconnect } = openComposer()

    controller.typeText('Typed just before leaving.')
    disconnect()
    await pane.settle()

    expect(savedTexts()).toEqual(['Typed just before leaving.'])
  })

  it('reports save state again after a teardown and a second connect', async () => {
    const { controller, disconnect } = openComposer()

    disconnect()
    controller.connect()
    controller.typeText('Typed after the remount.')
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS)

    expect(savedTexts()).toEqual(['Typed after the remount.'])
    expect(controller.getSnapshot().autosave.status).toBe('saved')
  })
})

// Delete draft removes the reply on the server and empties the box to match.
describe('a saved draft deleted while the composer stays open', () => {
  it('empties the box, shows no Saved state and drops the undo history', async () => {
    const { controller, actions } = openComposer()
    controller.typeText('Thanks for the kind words.')
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS)

    await controller.deleteDraft(actions.deleteDraft)

    const after = controller.getSnapshot()
    expect(replyServer.deleteReplyFn).toHaveBeenCalledTimes(1)
    expect(after.draft.text).toBe('')
    expect(after.autosave).toEqual({ status: 'idle', error: null })
    expect(after.history).toEqual([])
    controller.undo()
    expect(controller.getSnapshot().draft.text).toBe('')
  })

  it('sends the revision the screen holds with the delete', async () => {
    const { controller, actions } = openComposer()
    controller.typeText('Thanks for the kind words.')
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS)

    await controller.deleteDraft(actions.deleteDraft)

    expect(replyServer.deleteReplyFn).toHaveBeenCalledWith({
      data: { reviewId: REVIEW_ID, expectedReply: { id: 'reply-1', stateRevision: 2 } },
    })
  })

  it('leaves the box and autosave alone when the delete fails', async () => {
    const { controller, actions } = openComposer()
    controller.typeText('Thanks for the kind words.')
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS)
    const before = controller.getSnapshot()
    replyServer.deleteReplyFn.mockRejectedValueOnce(new Error('delete failed'))

    await expect(controller.deleteDraft(actions.deleteDraft)).rejects.toThrow(
      'delete failed',
    )

    expect(controller.getSnapshot()).toBe(before)
    expect(before.draft.text).toBe('Thanks for the kind words.')
    expect(before.autosave.status).toBe('saved')
  })

  it('does not treat the deleted text as saved when it is typed again', async () => {
    const { controller, actions } = openComposer()
    controller.typeText('Thanks for the kind words.')
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS)
    await controller.deleteDraft(actions.deleteDraft)
    replyServer.draftReplyFn.mockClear()

    controller.typeText('Thanks for the kind words.')
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS)

    expect(savedTexts()).toEqual(['Thanks for the kind words.'])
    expect(controller.getSnapshot().autosave.status).toBe('saved')
  })

  it('sends no held edit after the delete when a save was in flight', async () => {
    const { controller, actions } = openComposer()
    const order: string[] = []
    let releaseFirstSave: () => void = () => undefined
    let revision = 1
    replyServer.draftReplyFn.mockImplementation(
      async ({ data }: { data: { text: string } }) => {
        order.push(`save:${data.text}`)
        if (order.length === 1)
          await new Promise<void>((resolve) => {
            releaseFirstSave = resolve
          })
        return { ...savedReply, text: data.text, stateRevision: ++revision }
      },
    )
    replyServer.deleteReplyFn.mockImplementation(async () => {
      order.push('delete')
      return DELETED
    })
    controller.typeText('Thanks for the kind words.')
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS)
    controller.typeText('Thanks for the kind words, truly.')
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS)

    const deleting = controller.deleteDraft(actions.deleteDraft)
    releaseFirstSave()
    await deleting
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS * 2)

    expect(order).toEqual(['save:Thanks for the kind words.', 'delete'])
    expect(controller.getSnapshot().draft.text).toBe('')
  })

  it('writes the held edit again when the delete fails', async () => {
    const { controller, actions } = openComposer()
    controller.typeText('Thanks for the kind words.')
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS)
    controller.typeText('Thanks for the kind words, truly.')
    replyServer.deleteReplyFn.mockRejectedValueOnce(new Error('delete failed'))
    replyServer.draftReplyFn.mockClear()

    await expect(controller.deleteDraft(actions.deleteDraft)).rejects.toThrow(
      'delete failed',
    )
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS)

    expect(savedTexts()).toEqual(['Thanks for the kind words, truly.'])
  })

  it('saves further typing as a new draft', async () => {
    const { controller, actions } = openComposer()
    controller.typeText('Thanks for the kind words.')
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS)
    await controller.deleteDraft(actions.deleteDraft)
    replyServer.draftReplyFn.mockClear()

    controller.typeText('Thanks, truly.')
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS)

    expect(savedTexts()).toEqual(['Thanks, truly.'])
    expect(controller.getSnapshot().autosave.status).toBe('saved')
  })
})

// A language pick chooses the language the assist acts in. It is not an edit
// of saved words: the server refuses to retag unchanged words on an ordinary
// save, so the composer keeps the exact saved tag for them and gives the picked
// language only to words that really change.
describe('a language pick over saved words', () => {
  const BULGARIAN = 'bg-Cyrl'

  it('sends no save from the AI menu pick, and Submit still goes through', async () => {
    const { controller, server } = openComposer({ propertyLanguage: BULGARIAN })

    const scope = controller.updateLanguage(BULGARIAN)
    await pane.settle()
    await controller.flushForAi(controller.getSnapshot().draft)
    await controller.submit()

    expect(scope.draft.languageTag).toBe(BULGARIAN)
    expect(controller.getSnapshot().draft.languageTag).toBe(BULGARIAN)
    expect(server.refusals).toBe(0)
    expect(draftCalls()).toEqual([])
    expect(controller.getSnapshot().autosave.status).not.toBe('error')
    expect(replyServer.submitReplyFn).toHaveBeenCalledTimes(1)
  })

  it('keeps saved wording after selecting a different template language', async () => {
    const { controller, server } = openComposer({ propertyLanguage: BULGARIAN })

    controller.updateLanguage(BULGARIAN)
    controller.blur()
    await pane.settle()

    expect(server.refusals).toBe(0)
    expect(draftCalls()).toEqual([])
  })

  it('submits a reopened legacy draft with no saved tag after a property default appeared', async () => {
    const { controller, server } = openComposer({ initialLanguageTag: null })
    expect(controller.getSnapshot().draft.languageTag).toBe('en-Latn')

    await controller.submit()

    expect(server.refusals).toBe(0)
    expect(draftCalls()).toEqual([])
    expect(replyServer.submitReplyFn).toHaveBeenCalledTimes(1)
  })

  it('submits a draft saved under an equivalent tag without rewriting the tag', async () => {
    const { controller, server } = openComposer({ initialLanguageTag: 'en' })

    controller.blur()
    await controller.submit()

    expect(server.refusals).toBe(0)
    expect(server.held.tag).toBe('en')
    expect(replyServer.submitReplyFn).toHaveBeenCalledTimes(1)
  })

  it('saves the next real edit in the picked language', async () => {
    const { controller, server } = openComposer({ propertyLanguage: BULGARIAN })

    controller.updateLanguage(BULGARIAN)
    controller.typeText('Благодарим ви за престоя.')
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS)

    expect(draftCalls()).toEqual([
      expect.objectContaining({
        text: 'Благодарим ви за престоя.',
        replyLanguageTag: BULGARIAN,
      }),
    ])
    expect(server.held.tag).toBe(BULGARIAN)
    expect(controller.getSnapshot().autosave.status).toBe('saved')
  })

  it('still saves unsaved typing at once in a newly picked language', async () => {
    const { controller } = openComposer({ propertyLanguage: BULGARIAN })

    controller.typeText('Благодарим ви.')
    controller.updateLanguage(BULGARIAN)
    await pane.settle()

    expect(draftCalls()).toEqual([
      expect.objectContaining({ text: 'Благодарим ви.', replyLanguageTag: BULGARIAN }),
    ])
  })

  it('keeps the saved tag when the words are typed back to the saved ones', async () => {
    const { controller, server } = openComposer({ propertyLanguage: BULGARIAN })

    controller.updateLanguage(BULGARIAN)
    controller.typeText(`${SAVED_TEXT} `)
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS)
    await controller.submit()

    expect(server.refusals).toBe(0)
    expect(server.held.tag).toBe('en-Latn')
    expect(replyServer.submitReplyFn).toHaveBeenCalledTimes(1)
  })

  it('replays a save whose answer was lost in its own language after a pick', async () => {
    const { controller, server } = openComposer({ propertyLanguage: BULGARIAN })
    server.loseNextAck = true
    controller.typeText('Thanks for the kind words.')
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS)
    expect(controller.getSnapshot().autosave.status).toBe('error')

    controller.updateLanguage(BULGARIAN)
    await pane.settle()
    await controller.retrySave()
    await controller.submit()

    expect(server.refusals).toBe(0)
    expect(draftCalls().map((call) => call.replyLanguageTag)).toEqual([
      'en-Latn',
      'en-Latn',
    ])
    expect(controller.getSnapshot().autosave.status).toBe('saved')
    expect(replyServer.submitReplyFn).toHaveBeenCalledTimes(1)
  })

  it('saves Undo of an accepted AI draft under the earlier words’ tag', async () => {
    const { controller, server } = openComposer({ propertyLanguage: BULGARIAN })
    const aiDraft = { text: 'Благодарим за отзива.', languageTag: BULGARIAN }
    await controller.acceptAiDraft(aiDraft, 'token-1')
    controller.adopt(aiDraft, 'personalized')

    controller.undo()
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS)

    expect(server.refusals).toBe(0)
    expect(server.held).toEqual({ text: SAVED_TEXT, tag: 'en-Latn' })
    expect(controller.getSnapshot().selectedLanguage).toBe('en-Latn')
    expect(controller.getSnapshot().autosave.status).toBe('saved')
  })

  it('reads Saved again after detection without a save', async () => {
    const { controller } = openComposer()

    controller.updateLanguage(AUTO_DETECT_REVIEW_LANGUAGE)
    expect(controller.getSnapshot().autosave.status).toBe('unsaved')
    controller.updateLanguage('en-Latn')
    await pane.settle()

    expect(controller.getSnapshot().autosave.status).toBe('saved')
    expect(draftCalls()).toEqual([])
  })

  it('leaves a blank composer alone on a pick and saves its first words in that language', async () => {
    const { controller } = openComposer({
      initialText: '',
      initialLanguageTag: null,
      propertyLanguage: BULGARIAN,
    })

    controller.updateLanguage('en-Latn')
    await pane.settle()
    expect(draftCalls()).toEqual([])
    expect(controller.getSnapshot().autosave.status).toBe('idle')

    controller.typeText('Thank you.')
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS)
    expect(draftCalls()).toEqual([
      expect.objectContaining({ text: 'Thank you.', replyLanguageTag: 'en-Latn' }),
    ])
  })

  it('gives a deleted draft’s retyped words the picked language', async () => {
    const { controller, actions, server } = openComposer({ propertyLanguage: BULGARIAN })
    await controller.deleteDraft(actions.deleteDraft)
    server.held = { text: '', tag: null }

    controller.updateLanguage(BULGARIAN)
    controller.typeText(SAVED_TEXT)
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS)

    expect(draftCalls()).toEqual([
      expect.objectContaining({ text: SAVED_TEXT, replyLanguageTag: BULGARIAN }),
    ])
  })
})
