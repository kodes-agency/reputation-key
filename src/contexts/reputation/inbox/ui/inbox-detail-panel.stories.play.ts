import { toast } from 'sonner'
import { REPLY_DRAFTING_V2_VERSIONS } from '#/shared/reply/schema'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { ServerFunctionError } from '#/shared/auth/server-function-error'
import type { StreamStub } from './inbox-detail-content.stories.play'
import type { pendingReplyFixture } from '../../replies/ui/composer/reply-editor.stories.play'

type Draft = ReturnType<typeof pendingReplyFixture>
type InstallSave = (
  name: 'draftReplyFn',
  save: (input: unknown) => Promise<unknown>,
) => () => void

export type InterruptedDraft =
  | 'clean'
  | 'conflict'
  | 'late'
  | 'refused'
  | 'refreshed'
  | 'phone'
  | 'note'
  | 'lateSuccess'
  | 'lateTeardown'
  | 'undo'
  | 'language'
  | 'languageFailure'
  | 'duringOutage'
  | 'confirmed'
  | 'olderRead'
  | 'switchLanguage'

const note = 'Please call the breakfast team.'
const next = 'Thank you. We have moved breakfast to the terrace.'
const retrySave = { name: 'Try saving again' }

function interruptedWords(
  scenario: InterruptedDraft,
  replacement: Draft,
  initial: Draft | null,
  reviewLanguage: string | null,
) {
  const typed = reviewLanguage
    ? 'Bizi tercih ettiğiniz için teşekkürler.'
    : !initial
      ? 'Thank you for staying with us.'
      : ' Sorry!'
  const extra = reviewLanguage ? ' Sizi tekrar bekleriz.' : ' We hope you visit again.'
  const first = (initial?.text ?? '') + typed
  const revision =
    scenario === 'lateTeardown' || scenario === 'duringOutage' ? ' Welcome back.' : ''
  const local = scenario === 'undo' ? replacement.text : first + revision
  return { typed, extra, first, revision, local }
}

const chosenLanguage = { name: 'AI tone and language: Professional, Turkish' }
async function chooseLanguage(canvas: ReturnType<typeof within>) {
  const button = canvas.getByRole('button', { name: /^AI tone and language:/ })
  await userEvent.click(button)
  const group = await within(document.body).findByRole('group', { name: 'Write in' })
  const option = within(group).getByRole('menuitem', {
    name: 'Turkish · review language',
  })
  await userEvent.click(option)
  await waitFor(() => expect(group).not.toBeInTheDocument())
  expect(await canvas.findByRole('button', chosenLanguage)).toBeVisible()
}

export function interruptedReply(
  scenario: InterruptedDraft,
  replacement: Draft,
  install: InstallSave,
) {
  const undo = scenario === 'undo'
  const buffered = scenario === 'lateTeardown' || undo
  const duringOutage = ['duringOutage', 'confirmed', 'olderRead'].includes(scenario)
  const switchLanguage = scenario === 'switchLanguage'
  const reviewLanguage = ['language', 'languageFailure', 'switchLanguage'].includes(
    scenario,
  )
    ? 'tr-Latn-TR'
    : null
  const lateSuccess = scenario === 'lateSuccess' || scenario === 'language'
  const delayed =
    lateSuccess ||
    buffered ||
    scenario === 'languageFailure' ||
    switchLanguage ||
    scenario === 'olderRead'
  const startsEmpty =
    ['phone', 'note'].includes(scenario) || duringOutage || (delayed && !undo)
  const initial = startsEmpty ? null : replacement
  const { typed, extra, first, revision, local } = interruptedWords(
    scenario,
    replacement,
    initial,
    switchLanguage ? null : reviewLanguage,
  )
  const newerDraft = !startsEmpty && !undo && scenario !== 'late'
  const firstWrite = {
    data: {
      reviewId: replacement.reviewId,
      text: first,
      ...(reviewLanguage && {
        replyLanguageTag: switchLanguage ? 'en-Latn' : reviewLanguage,
      }),
      expectedReply: initial
        ? { id: initial.id, stateRevision: initial.stateRevision }
        : null,
    },
  }
  const calls: unknown[] = []
  let phase: 'original' | 'failed' | 'retry'
  let save: PromiseWithResolvers<void>
  let secondSave: PromiseWithResolvers<void>
  let current: Draft | null

  async function readReply() {
    if (phase === 'retry' && scenario === 'olderRead') {
      const earlier = current
      save.resolve()
      await waitFor(() => expect(current?.text).toBe(first))
      return earlier
    }
    if (phase === 'failed')
      throw new ServerFunctionError(
        'InboxError',
        'Unavailable',
        scenario === 'refused' ? 'forbidden' : 'offline',
        scenario === 'refused' ? 403 : 503,
      )
    if (phase === 'retry' && newerDraft)
      return { ...replacement, stateRevision: replacement.stateRevision + 1, text: next }
    return current
  }

  function beforeEach() {
    phase = 'original'
    current = initial
    calls.length = 0
    save = Promise.withResolvers<void>()
    secondSave = Promise.withResolvers<void>()
    const reset = install('draftReplyFn', async (input) => {
      calls.push(input)
      if (calls.length === 1) {
        await save.promise
        if (!(lateSuccess || buffered || duringOutage || switchLanguage))
          throw new TypeError('Failed to fetch')
      } else if (duringOutage && calls.length === 2) {
        await secondSave.promise
      }
      const { data } = input as { data: { text: string; replyLanguageTag?: string } }
      current = {
        ...replacement,
        publicationCycle: initial?.publicationCycle ?? 0,
        stateRevision: (current?.stateRevision ?? 0) + 1,
        text: data.text,
        replyLanguageTag: data.replyLanguageTag ?? null,
      }
      return current
    })
    return () => {
      save.resolve()
      secondSave.resolve()
      reset()
      toast.dismiss()
    }
  }

  async function typeFirstDraft(field: HTMLElement) {
    await userEvent.type(field, typed)
    await waitFor(() => expect(calls).toHaveLength(1), { timeout: 3000 })
    expect(calls[0]).toMatchObject(firstWrite)
    if (undo) await userEvent.keyboard('{Backspace}'.repeat(typed.length))
    if (revision) await userEvent.type(field, revision)
  }

  async function finishQueuedSave(
    canvas: ReturnType<typeof within>,
    recovered: HTMLElement,
  ) {
    if (duringOutage) {
      expect(canvas.queryByRole('button', { name: 'Open latest reply' })).toBeNull()
      await userEvent.type(recovered, extra)
      await userEvent.tab()
      secondSave.resolve()
      await waitFor(() => expect(current?.text).toBe(local + extra), { timeout: 3000 })
      const laterWrites = calls.slice(1)
      // The interrupted edit may already be in flight or be superseded
      // by the new typing. Each write must use the previous acknowledgement.
      const edits = laterWrites.length === 1 ? [local + extra] : [local, local + extra]
      expect(laterWrites).toMatchObject(
        edits.map((text, index) => ({
          data: {
            reviewId: replacement.reviewId,
            text,
            expectedReply: { id: replacement.id, stateRevision: index + 1 },
          },
        })),
      )
      expect(await canvas.findByText('Saved')).toBeVisible()
      expect(await canvas.findByRole('textbox', { name: 'Public reply' })).toHaveValue(
        local + extra,
      )
      return
    }

    expect(calls).toHaveLength(1)
    expect(await canvas.findByRole('button', retrySave)).toBeVisible()
    // Flush the new edit while the first write still holds the queue.
    await userEvent.type(recovered, extra)
    await userEvent.tab()
    expect(calls).toHaveLength(1)
    save.resolve()
    expect(await canvas.findByText('Saved')).toBeVisible()
    expect(current?.text).toBe(local + extra)
    expect(calls[1]).toMatchObject({
      data: {
        expectedReply: {
          id: replacement.id,
          stateRevision: (initial?.stateRevision ?? 0) + 1,
        },
      },
    })
    expect(calls).toHaveLength(2)
    expect(await canvas.findByRole('textbox', { name: 'Public reply' })).toHaveValue(
      local + extra,
    )
  }

  async function retryDetail(
    canvas: ReturnType<typeof within>,
    refreshDetail: () => Promise<void>,
  ) {
    const editor = () => canvas.findByRole('textbox', { name: 'Public reply' })
    if (scenario === 'refreshed') {
      phase = 'retry'
      await refreshDetail()
      expect(await editor()).toHaveValue(local)
    }
    phase = 'failed'
    await refreshDetail()
    const retry = await canvas.findByRole('button', { name: 'Try again' })
    const copy = () => canvas.queryByRole('textbox', { name: 'Unsaved public reply' })
    if (scenario === 'clean' || scenario === 'refused') expect(copy()).toBeNull()
    else expect(copy()).toHaveValue(local)
    // The writing view goes with the detail, so the way out is back beside the error.
    if (scenario === 'phone')
      expect(canvas.getByRole('button', { name: 'Back to list' })).toBeVisible()
    if (!delayed) save.resolve()
    if (duringOutage && !delayed) {
      // The next detail will show our own older words. Keep any queued
      // save of the more recent edit unanswered until the pane reopens.
      await waitFor(() =>
        expect(current).toMatchObject({ text: first, stateRevision: 1 }),
      )
    }
    phase = 'retry'
    await userEvent.click(retry)
    if (scenario === 'conflict' || scenario === 'refreshed') {
      const open = await canvas.findByRole('button', { name: 'Open latest reply' })
      expect(copy()).toHaveValue(local)
      expect(canvas.queryByRole('textbox', { name: 'Public reply' })).toBeNull()
      await userEvent.click(open)
    }
  }

  async function retryOriginalLanguage(
    canvas: ReturnType<typeof within>,
    recovered: HTMLElement,
  ) {
    save.resolve()
    await waitFor(() => expect(current?.text).toBe(first))
    await userEvent.click(await canvas.findByRole('button', retrySave))
    await waitFor(() => expect(calls).toHaveLength(2))
    expect(calls[1]).toMatchObject({ data: { text: first, replyLanguageTag: 'en-Latn' } })
    expect(await canvas.findByText('Saved')).toBeVisible()
    expect(canvas.getByRole('button', chosenLanguage)).toBeVisible()
    await userEvent.type(recovered, extra)
    await waitFor(
      () =>
        expect(calls[2]).toMatchObject({
          data: { text: local + extra, replyLanguageTag: reviewLanguage },
        }),
      { timeout: 3000 },
    )
    expect(await canvas.findByText('Saved')).toBeVisible()
  }

  async function finishFirstSave(
    canvas: ReturnType<typeof within>,
    recovered: HTMLElement,
  ) {
    expect(calls).toHaveLength(1)
    if (scenario === 'languageFailure') save.resolve()
    if (lateSuccess) {
      // The detail retry has already returned the empty draft. Only this
      // successful write can tell the next edit which revision to name.
      save.resolve()
      await save.promise
      await userEvent.type(recovered, extra)
      await waitFor(() => expect(calls).toHaveLength(2), { timeout: 3000 })
      expect(calls[1]).toMatchObject({
        data: {
          reviewId: replacement.reviewId,
          text: local + extra,
          ...(reviewLanguage && { replyLanguageTag: reviewLanguage }),
          expectedReply: { id: replacement.id, stateRevision: 1 },
        },
      })
    } else {
      expect(await canvas.findByText('Not saved')).toBeVisible()
      if (scenario === 'phone') {
        // A keyboard focus opens the writing view, where the button stands elsewhere.
        canvas.getByRole('button', retrySave).focus()
        expect(
          await canvas.findByRole('button', { name: 'Back to review' }),
        ).toBeVisible()
        expect(canvas.getByRole('button', retrySave)).toHaveFocus()
      }
      const button = await canvas.findByRole('button', retrySave)
      expect(button).toBeVisible()
      expect(button).toBeEnabled()
      await userEvent.click(button)
      await waitFor(() => expect(calls).toHaveLength(2))
      expect(calls[1]).toMatchObject(firstWrite)
    }
    expect(await canvas.findByText('Saved')).toBeVisible()
    expect(canvas.queryByRole('button', retrySave)).toBeNull()
    expect(recovered).toHaveValue(lateSuccess ? local + extra : local)
    if (reviewLanguage) expect(canvas.getByRole('button', chosenLanguage)).toBeVisible()
  }

  async function play(root: HTMLElement, refreshDetail: () => Promise<void>) {
    const canvas = within(root)
    const editor = () => canvas.findByRole('textbox', { name: 'Public reply' })
    const noteTab = () => canvas.getByRole('tab', { name: 'Internal note' })
    const noteBox = () => canvas.getByRole('textbox', { name: 'Add a note' })
    if (scenario === 'phone') {
      await userEvent.click(await canvas.findByRole('button', { name: 'Reply…' }))
    }
    expect(await editor()).toHaveValue(initial?.text ?? '')
    if (reviewLanguage && !switchLanguage) await chooseLanguage(canvas)
    if (scenario === 'note') {
      await userEvent.click(noteTab())
      await userEvent.type(noteBox(), note)
      await userEvent.click(canvas.getByRole('tab', { name: 'Public reply' }))
    }
    if (scenario !== 'clean') await typeFirstDraft(await editor())
    if (switchLanguage) {
      await userEvent.tab()
      await chooseLanguage(canvas)
    }
    await retryDetail(canvas, refreshDetail)
    if (newerDraft) {
      expect(await editor()).toHaveValue(next)
      return
    }

    // No tap on the reply tab or collapsed bar after the detail read recovers.
    const recovered = await editor()
    expect(recovered).toBeVisible()
    expect(recovered).toHaveValue(local)
    if (scenario === 'confirmed') {
      expect(canvas.queryByRole('button', retrySave)).toBeNull()
      expect(canvas.queryByText('Not saved')).toBeNull()
      expect(calls).toHaveLength(1)
      return
    }
    if (switchLanguage) return retryOriginalLanguage(canvas, recovered)
    if (duringOutage || buffered) return finishQueuedSave(canvas, recovered)
    await finishFirstSave(canvas, recovered)
    if (scenario === 'note') {
      await userEvent.click(noteTab())
      expect(noteBox()).toHaveValue(note)
    }
  }

  return { beforeEach, readReply, play, reviewLanguage }
}

type InstallCommand = (
  name: 'draftReplyFn' | 'submitReplyFn',
  answer: (input: unknown) => Promise<unknown>,
) => () => void

const publicReply = { name: 'Public reply' }
const unsavedReply = { name: 'Unsaved public reply' }
const turkish = 'tr-Latn-TR'

export function refusedSubmission(
  original: Draft,
  install: InstallCommand,
  scenario: 'changed' | 'sameWords' | 'slow' | 'deleted' | 'edited' = 'changed',
) {
  const added = ' Please visit again.'
  const submitted =
    scenario === 'edited'
      ? { ...original, text: original.text + added, stateRevision: 2 }
      : original
  const latest = {
    ...original,
    stateRevision: submitted.stateRevision + 1,
    text:
      scenario === 'sameWords'
        ? original.text
        : 'Thank you. The evening team has moved deliveries to the back entrance.',
  }
  let current = original
  const submits: unknown[] = []
  let latestRead = false
  let release: PromiseWithResolvers<void>
  const saves: unknown[] = []
  function beforeEach() {
    current = original
    submits.length = saves.length = 0
    latestRead = false
    release = Promise.withResolvers<void>()
    const resetSave = install('draftReplyFn', async (input) => {
      saves.push(input)
      if (scenario === 'edited') current = submitted
      if (scenario === 'deleted')
        current = { ...original, text: 'Thank you for visiting.' }
      return current
    })
    const resetSubmit = install('submitReplyFn', async (input) => {
      submits.push(input)
      if (submits.length === 1)
        throw new ServerFunctionError(
          'ReviewError',
          'Reply status changed concurrently',
          'invalid_transition',
          400,
        )
      current = {
        ...latest,
        status: 'pending_approval',
        stateRevision: latest.stateRevision + 1,
        submittedAt: new Date(),
      }
      return current
    })
    return () => {
      release.resolve()
      resetSubmit()
      resetSave()
      toast.dismiss()
    }
  }

  async function play(root: HTMLElement) {
    const canvas = within(root)
    const submit = () =>
      userEvent.click(canvas.getByRole('button', { name: 'Send for approval' }))
    const submission = (stateRevision: number) => ({
      data: {
        reviewId: original.reviewId,
        expectedReply: { id: original.id, stateRevision },
      },
    })
    const editor = await canvas.findByRole('textbox', publicReply)
    expect(editor).toHaveValue(original.text)
    if (scenario === 'edited') {
      await userEvent.type(editor, added)
      await userEvent.tab()
      expect(await canvas.findByText('Saved')).toBeVisible()
      expect(saves).toMatchObject([{ data: { text: submitted.text } }])
    }
    current = latest
    await submit()
    await waitFor(() =>
      expect(submits).toMatchObject([submission(submitted.stateRevision)]),
    )
    await waitFor(() => expect(latestRead).toBe(true))
    if (scenario === 'slow') {
      // The refusal has arrived and the new revision is still being read.
      // Keep stale controls paused until the editor can compare both drafts.
      expect(canvas.getByRole('textbox', publicReply)).toBeDisabled()
      expect(canvas.getByRole('button', { name: 'Sending…' })).toBeDisabled()
      release.resolve()
    }
    const open = await canvas.findByRole('button', { name: 'Open latest reply' })
    const copy = canvas.getByRole('textbox', unsavedReply)
    expect(copy).toHaveValue(submitted.text)
    expect(copy).toHaveAttribute('readonly')
    await userEvent.click(open)
    const field = await canvas.findByRole('textbox', publicReply)
    if (scenario === 'deleted') {
      expect(field).toHaveValue('')
      await userEvent.type(field, 'Thank you for visiting.')
      await userEvent.tab()
      await waitFor(() =>
        expect(saves).toMatchObject([
          { data: { expectedReply: null, text: 'Thank you for visiting.' } },
        ]),
      )
      return
    }
    expect(field).toHaveValue(latest.text)
    await submit()
    await waitFor(() =>
      expect(submits).toMatchObject([
        submission(submitted.stateRevision),
        submission(latest.stateRevision),
      ]),
    )
    expect(saves).toHaveLength(scenario === 'edited' ? 1 : 0)
  }

  async function readReply() {
    if (current === latest) {
      latestRead = true
      if (scenario === 'slow') await release.promise
      if (scenario === 'deleted') return null
    }
    return current
  }
  return { beforeEach, readReply, play, reviewLanguage: null }
}

export function suggestionDuringRefresh(
  scenario: 'template' | 'refusedAi',
  original: Draft,
  install: InstallCommand,
  stream: Pick<StreamStub, 'scriptReplySuggestionStreamV2' | 'draftStreamResponseV2'>,
) {
  const text = 'Bizi tercih ettiğiniz için teşekkürler. Sizi tekrar bekleriz.'
  let current = original
  let offline = false
  let save: PromiseWithResolvers<void>
  const saves: unknown[] = []
  function beforeEach() {
    current = original
    offline = false
    saves.length = 0
    save = Promise.withResolvers<void>()
    const resetStream = stream.scriptReplySuggestionStreamV2(() =>
      stream.draftStreamResponseV2([
        {
          step: 'done',
          sequence: 1,
          result:
            scenario === 'refusedAi'
              ? {
                  status: 'ready',
                  profileVersion: REPLY_DRAFTING_V2_VERSIONS.profile,
                  replyText: text,
                  concreteLanguageTag: turkish,
                  provenanceToken: 'storybook-provenance-token',
                  expiresAtEpochMillis: Date.now() + 60_000,
                  baseReplyStateRevision: original.stateRevision,
                }
              : {
                  status: 'fallback',
                  kind: 'local_safe_template',
                  reason: 'language_not_personalized',
                  languageSource: 'explicit',
                  replyText: text,
                  concreteLanguageTag: turkish,
                },
        },
      ]),
    )
    const resetSave = install('draftReplyFn', async (input) => {
      saves.push(input)
      await save.promise
      if (scenario === 'refusedAi') throw new Error('Suggestion expired')
      current = { ...original, stateRevision: 2, text, replyLanguageTag: turkish }
      return current
    })
    return () => {
      save.resolve()
      resetSave()
      resetStream()
      toast.dismiss()
    }
  }
  async function readReply() {
    if (offline)
      throw new ServerFunctionError('InboxError', 'Unavailable', 'offline', 503)
    return current
  }
  async function play(root: HTMLElement, refreshDetail: () => Promise<void>) {
    const canvas = within(root)
    expect(await canvas.findByRole('textbox', publicReply)).toHaveValue(original.text)
    await chooseLanguage(canvas)
    await userEvent.click(canvas.getByRole('button', { name: 'Draft with AI' }))
    const useDraft = await canvas.findByRole('button', { name: 'Use draft' })
    expect(canvas.getByRole('textbox', publicReply)).toHaveValue(original.text)
    expect(saves).toEqual([])
    await userEvent.click(useDraft)
    await waitFor(() =>
      expect(saves).toMatchObject([
        {
          data: {
            text,
            replyLanguageTag: turkish,
            expectedReply: { id: original.id, stateRevision: 1 },
          },
        },
      ]),
    )
    offline = true
    await refreshDetail()
    const retry = await canvas.findByRole('button', { name: 'Try again' })
    const copy = canvas.getByRole('textbox', unsavedReply)
    expect(copy).toHaveAttribute('readonly')
    expect(copy).toHaveValue(scenario === 'template' ? text : original.text)
    save.resolve()
    if (scenario === 'refusedAi') {
      expect(saves[0]).toMatchObject({
        data: { provenanceToken: 'storybook-provenance-token' },
      })
      offline = false
      await userEvent.click(retry)
      expect(await canvas.findByRole('textbox', publicReply)).toHaveValue(original.text)
      expect(saves).toHaveLength(1)
      return
    }
    await waitFor(() => expect(current.text).toBe(text))
    offline = false
    await userEvent.click(retry)
    expect(await canvas.findByRole('textbox', publicReply)).toHaveValue(text)
    expect(canvas.getByRole('button', chosenLanguage)).toBeVisible()
    expect(saves).toHaveLength(1)
  }

  return { beforeEach, readReply, play, reviewLanguage: turkish }
}

export function autosaveDuringRefresh(
  scenario: 'older' | 'debounce' | 'queued',
  reply: Draft,
  install: InstallSave,
) {
  const first = 'Thank you.'
  const addition = ' Please visit again.'
  const words = scenario === 'debounce' ? first : first + addition
  const saves: unknown[] = []
  let current: Draft | null
  let phase: 'original' | 'failed' | 'retry'
  let save: PromiseWithResolvers<void>
  let second: PromiseWithResolvers<void>
  function beforeEach() {
    current = null
    phase = 'original'
    saves.length = 0
    save = Promise.withResolvers<void>()
    second = Promise.withResolvers<void>()
    const reset = install('draftReplyFn', async (input) => {
      saves.push(input)
      if (saves.length === 1) await save.promise
      if (scenario === 'older' && saves.length === 2) await second.promise
      const { data } = input as { data: { text: string; replyLanguageTag: string } }
      current = {
        ...reply,
        publicationCycle: 0,
        stateRevision: (current?.stateRevision ?? 0) + 1,
        text: data.text,
        replyLanguageTag: data.replyLanguageTag,
      }
      return current
    })
    return () => {
      save.resolve()
      second.resolve()
      reset()
      toast.dismiss()
    }
  }

  async function readReply() {
    if (phase === 'failed')
      throw new ServerFunctionError('InboxError', 'Unavailable', 'offline', 503)
    if (phase === 'retry' && scenario === 'older') {
      // The retry reads the first save, but its response arrives after the second.
      phase = 'original'
      const earlier = current
      second.resolve()
      await waitFor(() => expect(current?.stateRevision).toBe(2))
      return earlier
    }
    return current
  }

  function write(text: string, stateRevision: number, replyLanguageTag = 'en-Latn') {
    return {
      data: {
        reviewId: reply.reviewId,
        expectedReply: stateRevision ? { id: reply.id, stateRevision } : null,
        text,
        replyLanguageTag,
      },
    }
  }

  async function play(root: HTMLElement, refreshDetail: () => Promise<void>) {
    const canvas = within(root)
    const field = await canvas.findByRole('textbox', publicReply)
    await userEvent.type(field, first)
    if (scenario !== 'debounce') {
      await waitFor(() => expect(saves).toMatchObject([write(first, 0)]), {
        timeout: 3000,
      })
      await userEvent.type(field, addition)
      await userEvent.tab()
      expect(saves).toHaveLength(1)
    } else {
      expect(saves).toEqual([])
    }

    phase = 'failed'
    await refreshDetail()
    const retry = await canvas.findByRole('button', { name: 'Try again' })
    expect(canvas.getByRole('textbox', unsavedReply)).toHaveValue(words)
    if (scenario === 'older') {
      save.resolve()
      await waitFor(() => expect(saves[1]).toMatchObject(write(words, 1)), {
        timeout: 3000,
      })
      expect(current).toMatchObject({ text: first, stateRevision: 1 })
    }
    phase = 'retry'
    await userEvent.click(retry)
    const recovered = await canvas.findByRole('textbox', publicReply)
    expect(recovered).toHaveValue(words)
    expect(canvas.queryByText(/The reply changed/)).toBeNull()
    expect(canvas.queryByRole('button', { name: 'Open latest reply' })).toBeNull()

    if (scenario !== 'older') {
      await chooseLanguage(canvas)
      save.resolve()
      await waitFor(() => expect(current?.text).toBe(words))
      const retryButton = canvas.queryByRole('button', retrySave)
      if (retryButton) await userEvent.click(retryButton)
      await waitFor(() => expect(canvas.queryByRole('button', retrySave)).toBeNull())
    }
    const beforeEdit = saves.length
    const nextEdit = scenario === 'older' ? ' Welcome back.' : ' Teşekkürler.'
    await userEvent.type(recovered, nextEdit)
    await userEvent.tab()
    await waitFor(() => expect(current?.text).toBe(words + nextEdit), { timeout: 3000 })
    expect(await canvas.findByText('Saved')).toBeVisible()
    expect(saves).toHaveLength(beforeEdit + 1)
    expect(saves[0]).toMatchObject(write(first, 0))
    if (scenario === 'older') expect(beforeEdit).toBe(2)
    for (let i = 1; i < beforeEdit; i++) expect(saves[i]).toMatchObject(write(words, i))
    expect(saves[beforeEdit]).toMatchObject(
      write(words + nextEdit, beforeEdit, scenario === 'older' ? 'en-Latn' : turkish),
    )
    expect(recovered).toHaveValue(words + nextEdit)
  }

  return { beforeEach, readReply, play, reviewLanguage: turkish }
}
