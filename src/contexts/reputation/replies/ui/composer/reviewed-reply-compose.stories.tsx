import { useState, type ComponentProps } from 'react'
import type { Meta, StoryObj } from '@storybook/react'
import { expect, fireEvent, userEvent, waitFor, within } from 'storybook/test'
import {
  chooseFromMore,
  closeMenu,
  expectReadable,
  heldAnswer,
  openAiMenu,
  openMore,
} from './reply-tools.stories.play'
import type { InboxItemDetailResult } from '#/contexts/reputation/public-api'
import type { DraftCommand, DraftResult } from '#/shared/reply/draft-session'
import { withRole } from '../../../../../../.storybook/AuthedRouterDecorator'
import { ReplyComposer, type ComposerMode } from './reply-composer'
import { ReviewedReplyCompose } from './reviewed-reply-compose'
import {
  scope,
  pair,
  editorRead,
  savedReply,
  previewDraft,
  generation,
} from './reviewed-editor-fixtures'
import type { ReviewedEditorActions, SubmitReviewed } from './reviewed-editor-actions'
import type { DraftDeliveryCommand } from '../../reply-delivery.contracts'
import type { SavedReply } from '../../saved-reply.contracts'
import { TITLE, FIRST, LIST, loadedFrom, preview } from './reviewed-library-fixtures'

const meta: Meta<typeof ReviewedReplyCompose> = {
  title: 'Inbox/ReviewedReplyCompose',
  component: ReviewedReplyCompose,
  decorators: [withRole('PropertyManager')],
  parameters: { layout: 'padded' },
}
export default meta
type Story = StoryObj<typeof ReviewedReplyCompose>
const manual = 'Thank you for telling us about the noise at breakfast.'
const noData = async (): Promise<never> => {
  throw Error('Unexpected request')
}
type Mode =
  | 'manual'
  | 'save_held'
  | 'unidentified'
  | 'lost'
  | 'local'
  | 'rating_es'
  | 'phrase_es'
  | 'no_phrase'
  | 'no_opening'
  | 'no_style'
  | 'detected'
  | 'same_tag'
  | 'provider'
  | 'missing_receipt'
  | 'provider_refused'
  | 'provider_held'
  | 'stale'
function storyReplySettings(
  mode: Mode,
  local: boolean,
  missing: boolean,
  explicit: boolean,
): Parameters<typeof editorRead>[1] {
  return {
    route: mode === 'rating_es' ? 'rating' : local ? 'short_phrase' : 'written',
    ...(missing
      ? {
          guestLanguage: mode === 'no_phrase' ? null : 'en-Latn',
          localReason:
            mode === 'no_phrase'
              ? ('choose_language' as const)
              : mode === 'no_opening'
                ? ('phrase_opening_unavailable' as const)
                : ('phrase_style_unavailable' as const),
          targets: [] as const,
        }
      : {}),
    ...(explicit
      ? {
          guestLanguage: null,
          propertyDefault: null,
          localReason: 'choose_language' as const,
          targets: ['en-Latn', 'es-Latn'] as const,
        }
      : mode === 'detected'
        ? { guestLanguage: null, propertyDefault: 'en-Latn' }
        : mode === 'same_tag'
          ? { propertyDefault: 'en-Latn' }
          : {}),
  }
}

function storyReviewText(mode: Mode, local: boolean) {
  if (mode === 'rating_es') return null
  if (local) return 'Thank you!'
  if (mode === 'detected') return 'Kahvaltı ve bahçeniz çok güzeldi. Teşekkürler!'
  return 'We enjoyed breakfast and the lovely garden.'
}

function storySavedLanguage(
  command: Extract<DraftDeliveryCommand, { text: string }>,
  start: SavedReply | null,
  explicit: boolean,
) {
  if (command.kind === 'text') return command.replyLanguageTag
  if (command.kind === 'restore') return start?.replyLanguageTag ?? null
  return explicit ? 'es-Latn' : 'en-Latn'
}

function scenario(mode: Mode) {
  const explicit = mode === 'rating_es' || mode === 'phrase_es'
  const missing = mode === 'no_phrase' || mode === 'no_opening' || mode === 'no_style'
  const local = mode === 'local' || explicit || missing
  const provider =
    mode === 'provider' ||
    mode === 'lost' ||
    mode === 'detected' ||
    mode === 'same_tag' ||
    mode === 'provider_refused' ||
    mode === 'provider_held'
  const start =
    mode === 'detected'
      ? savedReply({ replyLanguageTag: 'bg-Cyrl' })
      : explicit
        ? savedReply({ replyLanguageTag: null })
        : mode === 'missing_receipt' || mode === 'stale'
          ? savedReply()
          : null
  const loads: Parameters<ReviewedEditorActions['load']>[0][] = []
  const requests: DraftCommand[] = []
  const writes: DraftDeliveryCommand[] = []
  const submits: SubmitReviewed[] = []
  const order: string[] = []
  const measurements: string[] = []
  let saved: SavedReply | null = start
  const save = heldAnswer<void>()
  const detail = () => {
    const read = editorRead(saved, storyReplySettings(mode, local, missing, explicit))
    const action = read.action
    return {
      item: {
        sourceType: 'review',
        sourceId: scope.reviewId,
        propertyId: scope.propertyId,
      },
      reviewRating: 5,
      reviewText: storyReviewText(mode, local),
      replyInputVersion: scope.replyInputVersion,
      replyEditor: {
        ...read,
        action: action && {
          ...action,
          staleSelection: mode === 'stale',
          shorter: saved?.origin === 'provider',
          ...(saved?.origin === 'provider'
            ? { shorterTarget: 'review_language' as const }
            : {}),
        },
      },
      reply: saved,
      replyDraftingAvailable: provider || mode === 'missing_receipt',
    } as InboxItemDetailResult
  }
  const actions: ReviewedEditorActions = {
    refresh: async () => detail(),
    check: async () => ({ blocks: [], warnings: [], similar: false, maxSimilarity: 0 }),
    transport: noData,
    list: async (input) => {
      if (mode !== 'detected') return noData()
      return 'kind' in input ? preview('w1', FIRST) : LIST
    },
    load: async (input) => {
      if (mode !== 'detected') return noData()
      loads.push(input)
      return loadedFrom(input)
    },
    previewEdit: noData,
    commitEdit: noData,
    measure: (data) => {
      measurements.push(data.event)
    },
    ordinary: async (command, signal): Promise<DraftResult> => {
      requests.push(command)
      if (mode === 'provider_held' && command.kind === 'start' && requests.length === 1)
        await new Promise<never>((_, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason), { once: true })
        })
      if (mode === 'provider_refused')
        return { status: 'unavailable', reason: 'unavailable' }
      if (explicit && command.target.kind === 'explicit') {
        const draft = previewDraft(true)
        if (draft.status !== 'local_preview') return noData()
        return {
          ...draft,
          target: command.target,
          reason: mode === 'rating_es' ? 'rating' : 'short_phrase',
          scenario: mode === 'rating_es' ? 'stars_4_5' : 'praise',
          languageTag: command.target.tag,
          guestLanguage: null,
          text: 'Muchas gracias por su valoración.',
        }
      }
      if (command.target.kind === 'property_default' && command.targetTag === 'bg-Cyrl')
        return {
          ...previewDraft(),
          target: command.target,
          languageTag: command.targetTag,
          guestLanguage: null,
          text: 'Благодарим Ви за отзива за закуската и градината.',
        }
      if (mode === 'detected')
        return {
          ...previewDraft(),
          languageTag: 'tr-Latn-TR',
          guestLanguage: 'tr-Latn-TR',
          text: 'Kahvaltıyı beğenmenize çok sevindik.',
        }
      return previewDraft(local)
    },
    send: async (command) => {
      writes.push(command)
      order.push(command.kind)
      if (!('text' in command)) return noData()
      if (mode === 'lost' && writes.length === 1) throw Error('Lost acknowledgement')
      if (mode === 'save_held') await save.request()
      const writer = command.kind === 'accept_provider'
      const next = savedReply({
        stateRevision:
          mode === 'unidentified' ? 0 : (command.expectedReply?.stateRevision ?? 0) + 1,
        text: command.text,
        replyLanguageTag: storySavedLanguage(command, start, explicit),
        origin: writer
          ? 'provider'
          : command.kind === 'accept_local'
            ? 'local'
            : 'manual',
        aiGenerated: writer,
        measurementGenerationId: writer ? generation : null,
      })
      return {
        status: 'saved',
        reply: next,
        predecessor: command.kind === 'restore' ? 'none' : saved ? 'saved' : 'absent',
        restoreReceipt:
          explicit && command.kind === 'accept_local'
            ? 'rv1.reply-restore-v1.previous'
            : null,
      }
    },
    acknowledge: (_before, next) => {
      order.push('acknowledge')
      saved = next
    },
    remove: async () => {
      order.push('remove')
    },
    submit: async (data) => {
      order.push('submit')
      submits.push(data)
    },
  }
  const reset = () => {
    loads.length = 0
    requests.length =
      writes.length =
      submits.length =
      order.length =
      measurements.length =
        0
    saved = start
  }
  const args = {
    detail: detail(),
    actions,
    caretRequest: 1,
    isSaving: false,
    useStream: false,
  }
  return {
    requests,
    writes,
    submits,
    order,
    measurements,
    reset,
    args,
    loads,
    finishSave: () => save.resolve(),
    current: () => saved,
  }
}
function story(
  mode: Mode,
  play: (
    canvas: ReturnType<typeof within>,
    log: ReturnType<typeof scenario>,
  ) => Promise<void>,
): Story {
  const row = scenario(mode)
  return {
    args: row.args,
    beforeEach: () => row.reset(),
    play: ({ canvasElement }) => play(within(canvasElement), row),
  }
}
const submit = { name: 'Send for approval' }
const reply = { name: 'Public reply' }
const ai = { name: 'Draft with AI' }
const useDraft = { name: 'Use draft' }
const draftingNotice =
  /the AI service that can also analyze your reviews reads this one, with contact details and the customer’s name removed/i
const explain = { name: 'How AI drafting works' }
const wait = (millis: number) => new Promise<void>((done) => setTimeout(done, millis))

/**
 * Fills the field and leaves the focus in it, for a play that opens a menu
 * straight from there. Not typed with `userEvent`: that sends a `change` event of
 * its own when a field it typed in loses the focus, and a menu takes the focus
 * while React is still mounting it, where the nested event is an `act` warning.
 */
async function fillAndStay(field: HTMLElement, value: string) {
  await userEvent.click(field)
  await fireEvent.change(field, { target: { value } })
  expect(field).toHaveFocus()
}

function ComposerInNoteMode(props: ComponentProps<typeof ReviewedReplyCompose>) {
  const [mode, setMode] = useState<ComposerMode>('note')
  return (
    <ReplyComposer
      mode={mode}
      onModeChange={setMode}
      editTarget={null}
      replySlot={<ReviewedReplyCompose {...props} />}
      noteSlot={<p>Internal notes</p>}
    />
  )
}

export const NoBackgroundDraftInNoteMode: Story = {
  ...story('provider', async (canvas, log) => {
    await wait(2100)
    expect(log.requests).toEqual([])

    await userEvent.click(canvas.getByRole('tab', { name: 'Public reply' }))
    expect(canvas.getByRole('button', explain)).toBeVisible()
    await waitFor(() => expect(log.requests).toHaveLength(1), { timeout: 4000 })
    expect(log.requests[0]).toMatchObject({ v: 3, preparation: 'automatic' })
  }),
  render: (args) => <ComposerInNoteMode {...args} />,
}

function PhoneInboxDock(props: ComponentProps<typeof ReviewedReplyCompose>) {
  const [mode, setMode] = useState<ComposerMode>('reply')
  const [caretRequest, setCaretRequest] = useState(0)
  return (
    <div className="flex h-[calc(100dvh-160px)] flex-col overflow-hidden">
      <p className="min-h-0 flex-1">{props.detail.reviewText}</p>
      <ReplyComposer
        mode={mode}
        onModeChange={setMode}
        editTarget={null}
        collapse={{
          itemId: scope.reviewId,
          hasPendingWork: false,
          onExpand: (next) => {
            setMode(next)
            setCaretRequest((count) => count + 1)
          },
        }}
        replySlot={<ReviewedReplyCompose {...props} caretRequest={caretRequest} />}
        noteSlot={<p>Internal notes</p>}
      />
    </div>
  )
}

function expectReachable(element: HTMLElement) {
  element.scrollIntoView({ block: 'center' })
  const { top, height, left, width } = element.getBoundingClientRect()
  expect(
    element.contains(document.elementFromPoint(left + width / 2, top + height / 2)),
    `${element.getAttribute('aria-label') ?? element.textContent} can be reached by touch`,
  ).toBe(true)
}

export const DraftingOnAShortPhone: Story = {
  ...story('provider_held', async (canvas, log) => {
    expect([window.innerWidth, window.innerHeight]).toEqual([320, 568])
    await wait(2100)
    expect(log.requests).toEqual([])

    await userEvent.click(canvas.getByRole('button', { name: 'Reply…' }))
    const field = canvas.getByRole('textbox', reply)
    const draft = canvas.getByRole('button', ai)
    expectReachable(field)
    expect(draft).toHaveAccessibleDescription(draftingNotice)
    await userEvent.click(draft)
    expect(log.requests).toMatchObject([{ kind: 'start', preparation: 'explicit' }])
    expect(within(document.body).queryByRole('alertdialog')).toBeNull()
    const stop = await canvas.findByRole('button', { name: 'Stop' })
    expectReachable(stop)
    await userEvent.click(stop)
    expect(canvas.queryByRole('button', { name: 'Stop' })).toBeNull()

    const info = canvas.getByRole('button', explain)
    expectReachable(draft)
    expectReachable(info)
    await userEvent.click(info)
    const page = within(document.body)
    const text = await page.findByRole('dialog', explain)
    expect(text).toHaveTextContent(draftingNotice)
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(page.queryByRole('dialog', explain)).toBeNull())

    await userEvent.click(draft)
    const use = await canvas.findByRole('button', useDraft)
    expectReachable(use)
    await userEvent.click(use)
    await waitFor(() => expect(field).toHaveValue(previewDraft().text))
  }),
  parameters: {
    layout: 'fullscreen',
    viewport: {
      defaultViewport: 'shortPhone',
      viewports: {
        shortPhone: { name: 'Short phone', styles: { width: '320px', height: '568px' } },
      },
    },
  },
  render: (args) => <PhoneInboxDock {...args} />,
}

export const NoBackgroundDraftInAHiddenTab: Story = story(
  'provider',
  async (canvas, log) => {
    expect(canvas.getByRole('button', explain)).toBeVisible()
    const previous = Object.getOwnPropertyDescriptor(document, 'visibilityState')
    let visibility: DocumentVisibilityState = 'visible'
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => visibility,
    })
    const show = (visible: boolean) => {
      visibility = visible ? 'visible' : 'hidden'
      document.dispatchEvent(new Event('visibilitychange'))
    }
    try {
      await wait(1100)
      show(false)
      await wait(1100)
      expect(log.requests).toEqual([])

      show(true)
      await wait(1000)
      expect(log.requests).toEqual([])
      await waitFor(() => expect(log.requests).toHaveLength(1), { timeout: 3000 })
    } finally {
      if (previous) Object.defineProperty(document, 'visibilityState', previous)
      else Reflect.deleteProperty(document, 'visibilityState')
    }
  },
)

export const FirstSaveBeforeSubmit = story('manual', async (canvas, log) => {
  const field = canvas.getByRole('textbox', reply)
  await waitFor(() => expect(field).toHaveFocus())
  await userEvent.paste(manual)
  await userEvent.click(canvas.getByRole('button', submit))
  await waitFor(() => expect(log.submits).toHaveLength(1))
  expect(log.order).toEqual(['text', 'acknowledge', 'submit'])
  expect(log.writes).toEqual([
    { kind: 'text', ...scope, expectedReply: null, text: manual, replyLanguageTag: null },
  ])
  expect(log.submits).toEqual([
    {
      reviewId: scope.reviewId,
      expectedReply: { id: pair.id, stateRevision: 1 },
      expectedInputVersion: scope.replyInputVersion,
    },
  ])
})
export const UnidentifiedSaveKeepsText = story('unidentified', async (canvas, log) => {
  const field = canvas.getByRole('textbox', reply)
  await userEvent.click(field)
  await userEvent.paste(manual)
  await userEvent.click(canvas.getByRole('button', submit))
  expect(await canvas.findByRole('button', { name: 'Try saving again' })).toBeVisible()
  expect(field).toHaveValue(manual)
  expect(log.submits).toEqual([])
  expect(log.order).toEqual(['text'])
})
export const ExplicitPhraseWithoutAI = story('local', async (canvas, log) => {
  expect(canvas.queryByRole('button', explain)).toBeNull()
  expect(canvas.queryByRole('button', ai)).toBeNull()
  await chooseFromMore(canvas, 'Preview reply')
  const use = await canvas.findByRole('button', useDraft)
  expect(log.writes).toEqual([])
  await userEvent.click(use)
  const field = canvas.getByRole('textbox', reply)
  await waitFor(() => expect(field).toHaveValue(previewDraft(true).text))
  expect(log.requests[0]).toMatchObject({
    kind: 'start',
    preparation: 'explicit',
    ...scope,
    expectedReply: null,
  })
  expect(log.writes[0]).toMatchObject({
    kind: 'accept_local',
    credential: previewDraft(true).credential,
  })
  await chooseFromMore(canvas, 'Undo')
  await waitFor(() => expect(field).toHaveValue(''))
  expect(log.order).toEqual(['accept_local', 'acknowledge', 'remove', 'acknowledge'])
})

export const ManualReplyAfterAiRefusal = story(
  'provider_refused',
  async (canvas, log) => {
    await userEvent.click(canvas.getByRole('button', ai))
    expect(await canvas.findByText(/no suggestion is available/i)).toBeVisible()
    expect(
      canvas.queryByRole('button', { name: 'Preview a checked template' }),
    ).toBeNull()
    expect(log.writes).toEqual([])

    await userEvent.click(canvas.getByRole('textbox', reply))
    await userEvent.paste(manual)
    await userEvent.click(canvas.getByRole('button', submit))
    await waitFor(() => expect(log.order).toEqual(['text', 'acknowledge', 'submit']))
  },
)

export const LostProviderAcceptance = story('lost', async (canvas, log) => {
  await userEvent.click(canvas.getByRole('button', ai))
  await userEvent.click(await canvas.findByRole('button', useDraft))
  const field = canvas.getByRole('textbox', reply)
  expect(field).toHaveValue('')
  await userEvent.click(await canvas.findByRole('button', { name: 'Try saving again' }))
  await waitFor(() => expect(field).toHaveValue(previewDraft().text))
  expect(log.requests).toHaveLength(1)
  expect(log.writes).toHaveLength(2)
  expect(log.writes[0]).toMatchObject({
    kind: 'accept_provider',
    credential: previewDraft().credential,
    expectedReply: null,
  })
  expect(log.writes[1]).toEqual(log.writes[0])
  expect(log.measurements).toEqual(['shown'])
  await userEvent.click(canvas.getByRole('button', submit))
  await waitFor(() => expect(log.submits).toHaveLength(1))
  expect(log.submits[0]).toMatchObject({
    expectedReply: { id: pair.id, stateRevision: 1 },
    expectedInputVersion: scope.replyInputVersion,
    measurement: { generationId: generation, replyRevision: 1, distance: 0 },
  })
})
export const ShorterAfterAcknowledgment = story('provider', async (canvas, log) => {
  const draft = canvas.getByRole('button', ai)
  expect(canvas.getByRole('button', explain)).toBeVisible()
  expect(draft).toHaveAccessibleDescription(draftingNotice)
  await userEvent.click(draft)
  const accept = await canvas.findByRole('button', useDraft)
  expect(canvas.getByRole('button', { name: 'Try again' })).toHaveAccessibleDescription(
    draftingNotice,
  )
  await userEvent.click(canvas.getByRole('button', { name: 'Adjust draft' }))
  const page = within(document.body)
  expect(
    await page.findByRole('menuitem', { name: 'Omit contact details' }),
  ).toHaveAccessibleDescription(draftingNotice)
  await userEvent.keyboard('{Escape}')
  const before = await openAiMenu(canvas)
  expect(before.queryByRole('menuitem', { name: 'Shorter' })).toBeNull()
  await closeMenu()
  await userEvent.click(accept)
  const field = canvas.getByRole('textbox', reply)
  await waitFor(() => expect(field).toHaveFocus())
  expect(log.measurements).toEqual(['shown'])
  await userEvent.click(await canvas.findByRole('button', { name: 'AI draft · English' }))
  expect(
    await page.findByRole('menuitem', {
      name: 'Regenerate in Bulgarian · property default',
    }),
  ).toHaveAccessibleDescription(draftingNotice)
  await userEvent.keyboard('{Escape}')
  const shorter = (await openAiMenu(canvas)).getByRole('menuitem', { name: 'Shorter' })
  expect(shorter).toHaveAccessibleDescription(draftingNotice)
  await userEvent.click(shorter)
  await waitFor(() => expect(log.requests).toHaveLength(2))
  expect(log.requests[1]).toMatchObject({
    kind: 'start',
    trigger: 'shorter',
    target: { kind: 'review_language' },
    targetTag: 'en-Latn',
    expectedReply: { id: pair.id, stateRevision: 1 },
  })
  expect(log.writes).toHaveLength(1)
})
export const UndoWithoutReceipt = story('missing_receipt', async (canvas, log) => {
  await userEvent.click(canvas.getByRole('button', ai))
  await userEvent.click(await canvas.findByRole('button', useDraft))
  await chooseFromMore(canvas, 'Undo')
  expect(canvas.getByRole('textbox', reply)).toHaveValue(savedReply().text)
  expect(await canvas.findByText(/for review only/i)).toBeVisible()
  expect(canvas.getByRole('button', submit)).toBeDisabled()
  expect(log.submits).toEqual([])
  expect(log.order).toEqual(['accept_provider', 'acknowledge'])
})
export const StaleReopenedReply = story('stale', async (canvas, log) => {
  expect(canvas.getByRole('textbox', reply)).toHaveValue(savedReply().text)
  expect(canvas.getByRole('button', submit)).toBeDisabled()
  expect(log.submits).toEqual([])
  expect(log.writes).toEqual([])
})

function spanishAndUndo(mode: 'rating_es' | 'phrase_es') {
  return story(mode, async (canvas, log) => {
    const field = canvas.getByRole('textbox', reply)
    const page = within(document.body)
    const more = await openMore(canvas)
    expect(more.queryByRole('menuitem', { name: 'Preview reply' })).toBeNull()
    await closeMenu()
    await userEvent.click(canvas.getByRole('button', { name: 'Choose language' }))
    expect(page.queryByRole('menuitem', { name: 'Bulgarian' })).toBeNull()
    await userEvent.click(await page.findByRole('menuitem', { name: 'Spanish' }))
    await userEvent.click(await canvas.findByRole('button', useDraft))
    await waitFor(() => expect(field).toHaveValue('Muchas gracias por su valoración.'))
    expect(log.requests).toHaveLength(1)
    expect(log.requests[0]).toMatchObject({
      kind: 'start',
      target: { kind: 'explicit', tag: 'es-Latn' },
      targetTag: 'es-Latn',
      expectedReply: pair,
    })
    expect(log.current()?.replyLanguageTag).toBe('es-Latn')
    expect(field).toHaveAttribute('lang', 'es-Latn')
    await chooseFromMore(canvas, 'Undo')
    await waitFor(() =>
      expect(log.current()).toMatchObject({
        stateRevision: 9,
        origin: 'manual',
        replyLanguageTag: null,
      }),
    )
    expect(field).toHaveValue('My original draft')
    expect(field).not.toHaveAttribute('lang')
    expect(log.writes.map((command) => command.kind)).toEqual(['accept_local', 'restore'])
    expect(log.measurements).toEqual([])
    expect(log.loads).toHaveLength(0)
  })
}
export const RatingLanguageUndo = spanishAndUndo('rating_es')
export const ShortPhraseLanguageUndo = spanishAndUndo('phrase_es')

function missingPhrase(mode: 'no_opening' | 'no_style' | 'no_phrase') {
  return story(mode, async (canvas, log) => {
    const message =
      mode === 'no_opening'
        ? 'No approved short reply matches your opening. You can write a reply or choose a template.'
        : 'No approved short reply matches your settings.'
    expect(await canvas.findByText(message)).toBeVisible()
    expect(canvas.getByRole('textbox', reply)).toBeEnabled()
    expect(
      canvas.queryByRole('button', { name: /Choose language|Draft with AI/ }),
    ).toBeNull()
    const more = await openMore(canvas)
    expect(more.queryByRole('menuitem', { name: /Preview reply/ })).toBeNull()
    await closeMenu()
    expect(log.writes).toEqual([])
    expect(log.loads).toEqual([])
    expect(log.requests).toEqual([])
  })
}
export const NoCompatibleOpening = missingPhrase('no_opening')
export const NoCompatibleStyle = missingPhrase('no_style')
export const NoApprovedLanguage = missingPhrase('no_phrase')

export const DetectionSurvivesLibraryAndUndo = story('detected', async (canvas, log) => {
  const page = within(document.body)
  const openLanguages = async () => {
    await userEvent.click(canvas.getByRole('button', { name: /^AI tone and language/ }))
    return within(await page.findByRole('group', { name: 'Write in' }))
  }
  const field = canvas.getByRole('textbox', reply)
  const options = await openLanguages()
  await userEvent.click(options.getByRole('menuitem', { name: 'Detect automatically' }))
  await userEvent.click(canvas.getByRole('button', ai))
  await userEvent.click(await canvas.findByRole('button', { name: 'Dismiss' }))
  expect(log.requests[0]).toMatchObject({
    target: { kind: 'review_language' },
    targetTag: null,
  })
  await chooseFromMore(canvas, TITLE)
  const dialog = within(await page.findByRole('alertdialog'))
  await userEvent.click(dialog.getByRole('button', { name: 'Load template' }))
  await waitFor(() => expect(field).toHaveValue(FIRST))
  expect(log.loads).toHaveLength(1)
  expect(log.loads[0]).toMatchObject({
    expectedReply: pair,
    replyInputVersion: scope.replyInputVersion,
  })
  const after = await openLanguages()
  expect(
    after.getByRole('menuitem', { name: 'Turkish · review language' }),
  ).not.toHaveAttribute('aria-current')
  expect(
    after.getByRole('menuitem', { name: 'English · property default' }),
  ).toHaveAttribute('aria-current', 'true')
  await userEvent.keyboard('{Escape}')
  await chooseFromMore(canvas, 'Undo')
  await waitFor(() =>
    expect(log.current()).toMatchObject({
      origin: 'manual',
      replyLanguageTag: 'bg-Cyrl',
      stateRevision: 9,
    }),
  )
  expect(field).toHaveAttribute('lang', 'bg-Cyrl')
  const restored = await openLanguages()
  expect(
    restored.getByRole('menuitem', { name: 'Bulgarian · saved draft' }),
  ).toHaveAttribute('aria-current', 'true')
  expect(
    restored.getByRole('menuitem', { name: 'Turkish · review language' }),
  ).not.toHaveAttribute('aria-current')
  await userEvent.keyboard('{Escape}')
  expect(log.writes).toHaveLength(1)
  expect(log.requests).toHaveLength(1)
})

export const SameLanguageDifferentTargets = story('same_tag', async (canvas, log) => {
  await userEvent.click(canvas.getByRole('button', ai))
  await waitFor(() =>
    expect(log.requests[0]).toMatchObject({
      target: { kind: 'review_language' },
      targetTag: 'en-Latn',
    }),
  )
  await userEvent.click(await canvas.findByRole('button', useDraft))
  await userEvent.click(
    (await openAiMenu(canvas)).getByRole('menuitem', { name: 'Shorter' }),
  )
  await waitFor(() =>
    expect(log.requests[1]).toMatchObject({
      trigger: 'shorter',
      target: { kind: 'review_language' },
      targetTag: 'en-Latn',
      expectedReply: { id: pair.id, stateRevision: 1 },
    }),
  )
  expect(log.writes).toHaveLength(1)
})

export const PreserveDraftChoicesThroughAutosave = story(
  'provider',
  async (canvas, log) => {
    const page = within(document.body)
    const open = () =>
      userEvent.click(canvas.getByRole('button', { name: /^AI tone and language/ }))
    await open()
    await userEvent.click(await page.findByRole('menuitem', { name: /^Bulgarian/ }))
    await open()
    await userEvent.click(await page.findByRole('menuitem', { name: 'Friendly' }))
    const field = canvas.getByRole('textbox', reply)
    await userEvent.click(field)
    await waitFor(() => expect(field).toHaveFocus())
    await userEvent.paste(manual)
    await waitFor(() => expect(log.order).toContain('acknowledge'), { timeout: 2500 })
    expect(log.writes[0]).toMatchObject({ kind: 'text', replyLanguageTag: null })
    await expect(
      canvas.getByRole('button', { name: 'AI tone and language: Friendly, Bulgarian' }),
    ).toBeEnabled()
    await userEvent.click(canvas.getByRole('button', ai))
    await canvas.findByRole('button', useDraft)
    expect(log.requests).toHaveLength(1)
    expect(log.requests[0]).toMatchObject({
      expectedReply: { id: pair.id, stateRevision: 1 },
      target: { kind: 'property_default' },
      targetTag: 'bg-Cyrl',
      tone: 'friendly',
      trigger: 'tone',
    })
  },
)

export const ProtectUnsavedLongText = story('manual', async (canvas, log) => {
  const field = canvas.getByRole('textbox', reply)
  const long = 'A detailed description of the guest experience. '.repeat(105)
  await fillAndStay(field, long)
  await chooseFromMore(canvas, 'Undo…')
  const page = within(document.body)
  const dialog = within(await page.findByRole('alertdialog'))
  await userEvent.click(dialog.getByRole('button', { name: 'Keep editing' }))
  expect(field).toHaveValue(long)
  await chooseFromMore(canvas, 'Undo…')
  const again = within(await page.findByRole('alertdialog'))
  await userEvent.click(again.getByRole('button', { name: 'Discard changes' }))
  await waitFor(() => expect(field).toHaveValue(''))
  expect(log.writes).toEqual([])
})

/**
 * Opening More from the field saves what was typed. Undo is offered while that
 * save runs, and one press takes the words back once it has finished.
 */
export const OneUndoWhileTheSaveRuns = story('save_held', async (canvas, log) => {
  const field = canvas.getByRole('textbox', reply)
  await fillAndStay(field, manual)
  const more = await openMore(canvas)
  await waitFor(() => expect(log.writes).toHaveLength(1))
  await userEvent.click(more.getByRole('menuitem', { name: 'Undo' }))
  await waitFor(() => expect(field).toHaveFocus())
  expect(field).toHaveValue(manual)
  log.finishSave()
  await waitFor(() => expect(field).toHaveValue(''))
  expect(log.order).toEqual(['text', 'acknowledge', 'remove', 'acknowledge'])
  await waitFor(() => expect(field).toHaveFocus())
})

/** Clearing a saved reply greys `Draft with AI`, and the row says what to do. */
export const ClearedTextSaysWhyAiWaits = story('missing_receipt', async (canvas) => {
  const reason = 'Undo or write something before drafting with AI.'
  const field = canvas.getByRole('textbox', reply)
  const draft = canvas.getByRole('button', ai)
  await waitFor(() => expect(draft).toBeEnabled())
  expect(canvas.queryByText(reason)).toBeNull()
  await fillAndStay(field, '')
  expectReadable(await canvas.findByText(reason))
  expect(draft).toBeDisabled()
  expect(draft.getAttribute('aria-describedby')).toContain(canvas.getByText(reason).id)
  await chooseFromMore(canvas, 'Undo')
  await waitFor(() => expect(field).toHaveValue(savedReply().text))
  expect(canvas.queryByText(reason)).toBeNull()
  expect(draft).toBeEnabled()
})
