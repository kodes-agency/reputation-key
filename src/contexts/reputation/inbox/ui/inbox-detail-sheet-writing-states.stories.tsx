// The main states of the phone's writing view in the real sheet, measured above the keyboard
// of three phones (`expectFits`). What the states do, and the rest of the row's states, are
// in `reply-writing-row.stories.tsx` and `reviewed-writing-row.stories.tsx`.
import type { Meta, StoryObj } from '@storybook/react'
import { expect, fireEvent, userEvent, waitFor, within } from 'storybook/test'
import {
  chooseFromMore,
  fillAndStay,
  openAiMenu,
} from '#/contexts/reputation/replies/ui/composer/reply-tools.stories.play'
import {
  editorRead,
  previewDraft,
  savedReply,
  scope,
} from '#/contexts/reputation/replies/ui/composer/reviewed-editor-fixtures'
import {
  withPermissions,
  withRole,
} from '../../../../../.storybook/AuthedRouterDecorator'
import {
  InboxDetailSheet,
  item,
  makeDetailState,
  openArgs,
  quietDetailFns,
  reviewDetail,
  waitingReply,
} from '../../../../../.storybook/inbox-detail-sheet-fixtures'
import { mockServerFn } from '../../../../../.storybook/mocks/mock-action'
import * as draftStream from '../../../../../.storybook/stubs/ai-reply-suggestion-stream'
import { scriptReplyCommand } from '../../../../../.storybook/stubs/review-reply-server'
import { expectFits } from '../../../../../.storybook/writing-view-fit'
import {
  replyTextarea,
  setKeyboard,
  sheetBody,
  sheetHeight,
  startWriting,
  textField,
  withKeyboard,
} from './inbox-detail-sheet-writing.stories.play'
import { atWindowSize } from '#/shared/testing/phone-width'
import { useState, type ComponentProps } from 'react'
import type { InboxServerFns } from '#/contexts/reputation/inbox/ui/page/types'
import type { InboxItemDetailResult } from '#/contexts/reputation/public-api'
import type { DraftEvent } from '#/shared/reply/draft-session'

const meta: Meta<typeof InboxDetailSheet> = {
  title: 'Inbox/Detail Sheet Writing States',
  component: InboxDetailSheet,
  parameters: { layout: 'fullscreen', viewport: { defaultViewport: 'mobileStaff' } },
}
export default meta
type Story = StoryObj<typeof InboxDetailSheet>

const AI = /^AI tone and language:/
const DRAFT = 'Draft with AI'
const INFO = 'How AI drafting works'
const MORE = 'More actions for this reply'
const SEND = 'Send for approval'
const EMPTY_ROW = { buttons: [DRAFT, AI, INFO, MORE], filled: DRAFT }
const TEXT_ROW = { buttons: [AI, INFO, MORE, SEND], filled: SEND }

const OWN_WORDS =
  'Thank you for telling us about your stay. We are glad that you enjoyed the breakfast.'
const SUGGESTED =
  'Dear Jane,\n\nThank you for your kind words about our team and the breakfast. Our manager would be glad to hear more about your night with us.\n\nWarm regards,\nHotel Elmwood'
const REVIEW =
  'The staff were friendly and the breakfast was wonderful, but the room was noisy at night and the air conditioning did not work.'

const draftItem = {
  ...item,
  propertyId: scope.propertyId,
  sourceId: scope.reviewId,
  propertyName: 'Hotel Elmwood',
}
const detail: InboxItemDetailResult = {
  ...reviewDetail,
  item: draftItem,
  reviewText: REVIEW,
  reviewReplyLanguage: 'en-Latn',
  propertyDefaultReplyLanguage: 'en-Latn',
  replyDraftingAvailable: true,
}
const newerBox: Partial<InboxItemDetailResult> = {
  replyEditor: editorRead(),
  replyInputVersion: scope.replyInputVersion,
}

type Server = Readonly<{
  /** What a save comes to. By default it is kept. */
  save?: () => Promise<unknown>
  /** What AI sends the ordinary box, and whether it goes on writing afterwards. */
  ai?: () => Response
  /** The same for the newer box, which opens its own channel. */
  channel?: Parameters<typeof draftStream.scriptDraftChannel>[0]
}>

/** What both boxes save; the ordinary one sends the text alone. */
type SaveData = Readonly<{
  text: string
  kind?: 'text' | 'accept_provider'
  replyLanguageTag?: string | null
}>

type SheetProps = ComponentProps<typeof InboxDetailSheet>

/** The newer box asks AI for another draft from More, so there the (i) stays. */
const suggestionRow = ({ detailState }: SheetProps) => ({
  buttons: [
    'Dismiss',
    ...(detailState.detail?.replyEditor ? [INFO] : []),
    MORE,
    'Use draft',
  ],
  filled: 'Use draft',
})

type Scene = Readonly<{
  detail?: Partial<InboxItemDetailResult>
  server?: Server
  decorator?: ReturnType<typeof withRole>
}>

function scene({
  detail: changes,
  server = {},
  decorator = withRole('PropertyManager'),
}: Scene): Pick<Story, 'args' | 'decorators' | 'beforeEach'> {
  const shown = { ...detail, ...changes }
  const isNewer = shown.replyEditor !== undefined
  const saved = (input: unknown) => {
    const { text, kind, replyLanguageTag } = (input as { data: SaveData }).data
    const isAi = kind === 'accept_provider'
    const reply = savedReply({
      stateRevision: 1,
      text,
      aiGenerated: isAi,
      origin: isAi ? 'provider' : 'manual',
      ...(kind === 'text' ? { replyLanguageTag } : {}),
    })
    return isNewer
      ? { status: 'saved', reply, predecessor: 'absent', restoreReceipt: null }
      : reply
  }
  const args: Partial<SheetProps> = {
    ...openArgs,
    item: shown.item,
    detailState: makeDetailState({ currentItem: shown.item, detail: shown }),
    detailFns: {
      ...quietDetailFns(shown.item.id),
      // The newer box reads the review again before it takes a draft.
      getInboxItemDetail: mockServerFn(
        async () => shown,
      ) as unknown as InboxServerFns['getInboxItemDetail'],
    },
  }
  return {
    args,
    decorators: [decorator],
    beforeEach: () => {
      const { save, ai, channel } = server
      const resets = [
        withKeyboard.beforeEach(),
        scriptReplyCommand('draftReplyFn', save ?? (async (input) => saved(input))),
        scriptReplyCommand('listReplyTemplatesFn', async () => ({
          groups: [],
          recommendedTemplateId: null,
          recommendedReason: null,
        })),
        ...(ai ? [draftStream.scriptReplySuggestionStreamV2(ai)] : []),
        ...(channel ? [draftStream.scriptDraftChannel(channel)] : []),
      ]
      return () => resets.forEach((reset) => reset())
    },
  }
}

/** Lines of a stream. `open`: AI has not finished. */
function linesOf(lines: readonly object[], open: boolean) {
  return new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        for (const line of lines)
          controller.enqueue(new TextEncoder().encode(`${JSON.stringify(line)}\n`))
        if (!open) controller.close()
      },
    }),
    {
      headers: { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store' },
    },
  )
}

/** What AI sends about the ordinary box's draft. */
function streamed(events: readonly object[], open = false) {
  return () =>
    linesOf(
      events.map((event, index) => ({ sequence: index + 1, ...event })),
      open,
    )
}

/** A save on its way, and one that never arrives. */
const unsaved: Server = { save: () => new Promise(() => undefined) }
const offline: Server = {
  save: async () => {
    throw new Error('offline')
  },
}
const stillWriting = streamed([{ step: 'reading' }], true)
const finished = () =>
  streamed([
    {
      step: 'done',
      result: {
        status: 'ready',
        profileVersion: 'reply-draft-v4',
        replyText: SUGGESTED,
        provenanceToken: 'story-token',
        expiresAtEpochMillis: Date.now() + 60_000,
        baseReplyStateRevision: 0,
        concreteLanguageTag: 'en-Latn',
      },
    },
  ])()
const refused = (reason: string, retryAfterEpochMillis: number | null = null) =>
  streamed([{ step: 'refused', reason, retryAfterEpochMillis }])

const field = () => sheetBody().findByRole('textbox', textField, { timeout: 10_000 })

async function write(text: string) {
  await startWriting()
  await fillAndStay(await field(), text)
}

async function askForADraft() {
  await startWriting()
  await userEvent.click(
    await sheetBody().findByRole('button', { name: DRAFT }, { timeout: 10_000 }),
  )
}

/** With words in the box the same request stands in the AI menu. */
async function askOverWords() {
  await write(OWN_WORDS)
  const menu = await openAiMenu(sheetBody())
  await userEvent.click(menu.getByRole('menuitem', { name: DRAFT }))
}

const firstLineTop = (text: HTMLElement) =>
  text.getBoundingClientRect().top + parseFloat(getComputedStyle(text).paddingTop)

const suggestion = () =>
  sheetBody().findByRole('region', { name: 'Draft suggestion' }, { timeout: 10_000 })

export const Empty: Story = {
  ...scene({}),
  play: async () => {
    await startWriting()
    await field()
    await expectFits(EMPTY_ROW)
  },
}

export const WithText: Story = {
  ...scene({ server: unsaved }),
  play: async () => {
    await write(OWN_WORDS)
    await expect(sheetBody().getByText('Saving…')).toBeVisible()
    await expectFits(TEXT_ROW)
  },
}

export const Saved: Story = {
  ...scene({}),
  play: async () => {
    await write(OWN_WORDS)
    await expect(
      await sheetBody().findByText('Saved', undefined, { timeout: 5_000 }),
    ).toBeVisible()
    await expectFits(TEXT_ROW)
  },
}

export const DraftingOverAnEmptyBox: Story = {
  ...scene({ server: { ai: stillWriting } }),
  play: async () => {
    await askForADraft()
    await expect(await sheetBody().findByRole('button', { name: 'Stop' })).toHaveFocus()
    const lines = sheetBody().getByRole('img', { name: 'Reply body is being written' })
    await expect(lines).toBeVisible()
    await expectFits({ buttons: ['Stop', MORE], filled: null })
    // The first line stands where the first line of the reply will.
    const { lineHeight, paddingTop } = getComputedStyle(replyTextarea())
    const middle =
      replyTextarea().getBoundingClientRect().top +
      parseFloat(paddingTop) +
      parseFloat(lineHeight) / 2
    // A mask draws the lines: the middle of the first one is 9 px under the top.
    const line = lines.getBoundingClientRect().top + 9
    await expect(Math.abs(line - middle)).toBeLessThanOrEqual(1)
  },
}

export const DraftingOverWords: Story = {
  ...scene({ server: { ai: stillWriting } }),
  play: async () => {
    await askOverWords()
    await sheetBody().findByRole('button', { name: 'Stop' })
    await expect(replyTextarea()).toHaveValue(OWN_WORDS)
    await expectFits({ buttons: ['Stop', MORE], filled: null })
  },
}

export const SuggestionReady: Story = {
  ...scene({ server: { ai: finished } }),
  play: async ({ args }) => {
    await askForADraft()
    const region = await suggestion()
    await expect(region).toHaveTextContent(/^AI suggestion · English/)
    // `Stop` is gone: what it held goes to the words, not to the button that drops them.
    await expect(
      within(region).getByRole('region', { name: 'Suggested reply' }),
    ).toHaveFocus()
    await expectFits(suggestionRow(args))
  },
}

export const SuggestionOverOwnWords: Story = {
  ...scene({ server: { ai: finished } }),
  play: async ({ args }) => {
    await askOverWords()
    await expect(await suggestion()).toHaveTextContent('Replaces what you wrote')
    await expectFits(suggestionRow(args))
  },
}

export const AdoptedDraft: Story = {
  ...scene({ server: { ai: finished } }),
  play: async () => {
    const box = await sheetBody().findByRole('button', { name: 'Reply…' })
    await expect(box).toBeVisible()
    // The newer box loads behind the bar.
    const before = await waitFor(replyTextarea, { timeout: 10_000 })
    await askForADraft()
    const words = within(await suggestion()).getByRole('region', {
      name: 'Suggested reply',
    })
    const top = firstLineTop(words)
    await userEvent.click(sheetBody().getByRole('button', { name: 'Use draft' }))
    await expect(await sheetBody().findByText('AI draft')).toBeVisible()
    await expect(await field()).toBe(before)
    await expect(before).toHaveValue(SUGGESTED)
    await expect(firstLineTop(before)).toBe(top)
    await expectFits(TEXT_ROW)
  },
}

export const TemplateFirst: Story = {
  ...scene({ detail: { reviewText: null, reviewReplyLanguage: null } }),
  play: async () => {
    await startWriting()
    await expectFits({
      buttons: ['Template', MORE],
      filled: 'Template',
      message: 'AI drafting needs review text.',
    })
  },
}

export const SaveFailed: Story = {
  ...scene({ server: offline }),
  play: async () => {
    await write(OWN_WORDS)
    await sheetBody().findByRole(
      'button',
      { name: 'Try saving again' },
      { timeout: 5_000 },
    )
    await expect(sheetBody().getByText('Not saved')).toBeVisible()
    await expectFits({ ...TEXT_ROW, message: /./ })
  },
}

export const OverTheLimit: Story = {
  ...scene({}),
  play: async () => {
    await write(`${OWN_WORDS} `.repeat(50))
    await expect(sheetBody().getByText(/^\d+\/4096$/)).toBeVisible()
    await expectFits({ ...TEXT_ROW, message: 'Shorten the reply before sending.' })
  },
}

export const UnfilledPlaceholder: Story = {
  ...scene({}),
  play: async () => {
    await write('Dear {guest_name}, thank you for staying with us.')
    await expectFits({ ...TEXT_ROW, message: /^Fill every template placeholder/ })
  },
}

export const AiBusy: Story = {
  ...scene({ server: { ai: () => refused('busy', Date.now() + 60_000)() } }),
  play: async () => {
    await askForADraft()
    await sheetBody().findByRole('button', { name: 'Use a template' })
    await expectFits({ ...EMPTY_ROW, message: /^AI drafting is handling other requests/ })
  },
}

export const AiRefusedWithAFix: Story = {
  ...scene({
    server: { ai: refused('not_authorized') },
    decorator: withRole('AccountAdmin'),
  }),
  play: async () => {
    await askForADraft()
    await expect(
      await sheetBody().findByRole('link', { name: 'Turn on AI replies' }),
    ).toBeVisible()
    // A second press would be refused too, so the link is the strongest way on.
    await expectFits({
      ...EMPTY_ROW,
      filled: null,
      message: 'AI is off for this property.',
    })
  },
}

/** Who cannot confirm the notice reads whom to ask, to the last word. */
export const AiRefusedForAManager: Story = {
  ...scene({ server: { ai: refused('consent_renewal_required') } }),
  play: async () => {
    await askForADraft()
    await sheetBody().findByRole('button', { name: 'Use a template' })
    await expectFits({
      ...EMPTY_ROW,
      filled: null,
      message: /Ask an account admin to confirm it\.$/,
    })
  },
}

export const PreviewOpen: Story = {
  ...scene({}),
  play: async () => {
    await write(OWN_WORDS)
    await chooseFromMore(sheetBody(), 'Preview')
    await expect(
      await sheetBody().findByRole('region', { name: 'Draft preview' }),
    ).toBeVisible()
    await expectFits({ buttons: ['Back to draft', SEND], filled: SEND })
  },
}

const liveReply = {
  ...waitingReply,
  text: OWN_WORDS,
  status: 'published' as const,
  approvedAt: new Date('2025-06-01T09:05:00Z'),
  publishedAt: new Date('2025-06-01T09:20:00Z'),
  publicationState: 'published' as const,
}

function editing(reply: typeof liveReply, place: string): Story {
  return {
    ...scene({ detail: { reply } }),
    play: async () => {
      await userEvent.click(
        await sheetBody().findByRole('button', { name: 'Edit reply' }),
      )
      await expect(
        await sheetBody().findByRole('heading', { name: 'Edit reply to Jane Doe' }),
      ).toBeVisible()
      await expect(
        within(sheetBody().getByRole('region', { name: 'Composer' })).getByText(place),
      ).toBeVisible()
      await expectFits({ buttons: ['Cancel', 'Review update'], filled: 'Review update' })
    },
  }
}
export const EditingALiveReply = editing(liveReply, 'Live on Google')
export const EditingARemovedReply = editing(
  Object.assign({}, liveReply, {
    googleReplyAbsent: true,
    googleReplyRemovalRevision: 1,
  }),
  'Removed from Google',
)

/** Someone who may reply but not write notes has one box, which is drawn the same. */
export const WithoutNotes: Story = {
  ...scene({ decorator: withPermissions(['inbox.read', 'reply.manage']) }),
  play: async () => {
    await write(OWN_WORDS)
    await expect(
      within(sheetBody().getByRole('region', { name: 'Composer' })).queryByRole('tab'),
    ).toBeNull()
    await expectFits(TEXT_ROW)
  },
}

const ARABIC_NAME = 'عبد الرحمن بن عبد العزيز المنصور الهاشمي'
const longNamed = { ...draftItem, reviewerName: ARABIC_NAME }

/** Nothing on the line before a right-to-left name or after it changes its place. */
export const TranslatedReviewWithALongName: Story = {
  ...scene({
    detail: {
      item: longNamed,
      reviewText:
        'كان الموظفون ودودين والإفطار رائعا، لكن الغرفة كانت صاخبة في الليل ولم يعمل مكيف الهواء.',
      reviewTranslatedText: REVIEW,
      reviewReplyLanguage: 'ar-Arab',
    },
  }),
  play: async () => {
    await startWriting()
    const name = sheetBody().getByRole('heading', { name: `Reply to ${ARABIC_NAME}` })
    await expect(name).toBeVisible()
    await expectFits(EMPTY_ROW)
    await userEvent.click(
      sheetBody()
        .getByRole('group', { name: 'Customer review' })
        .querySelector('summary')!,
    )
    await expectFits(EMPTY_ROW)
    // Opened, the name stands at the rating on the left, whatever its own direction.
    const named = document.createRange()
    named.selectNodeContents(
      within(sheetBody().getByRole('group', { name: 'Customer review' })).getByText(
        ARABIC_NAME,
      ),
    )
    await expect(named.getBoundingClientRect().left).toBeLessThan(80)
  },
}

type Channel = NonNullable<Server['channel']>

/** What AI sends about the newer box's draft, once the box is attached to it. */
const channelled =
  (events: (command: Parameters<Channel>[0]['data']) => readonly DraftEvent[]) =>
  (open = false): Channel =>
  ({ data }) => {
    const { nonce, generation } = data
    const attached = { status: 'control', nonce, generation, state: 'attached' } as const
    return linesOf(draftStream.draftChannelFrames([attached, ...events(data)]), open)
  }

const newer = (server?: Server) => scene({ detail: newerBox, server })
const draftsNow = {
  channel: channelled(() => [{ ...previewDraft(), text: SUGGESTED }])(),
}
const draftsLater = { channel: channelled(() => [])(true) }

export const NewerEmpty: Story = { ...newer(), play: Empty.play }
export const NewerWithText: Story = { ...newer(unsaved), play: WithText.play }
export const NewerSaved: Story = { ...newer(), play: Saved.play }
export const NewerDraftingOverAnEmptyBox: Story = {
  ...newer(draftsLater),
  play: DraftingOverAnEmptyBox.play,
}
export const NewerDraftingOverWords: Story = {
  ...newer(draftsLater),
  play: DraftingOverWords.play,
}
export const NewerSuggestionReady: Story = {
  ...newer(draftsNow),
  play: SuggestionReady.play,
}
export const NewerSuggestionOverOwnWords: Story = {
  ...newer(draftsNow),
  play: SuggestionOverOwnWords.play,
}
export const NewerAdoptedDraft: Story = { ...newer(draftsNow), play: AdoptedDraft.play }
export const NewerSaveFailed: Story = { ...newer(offline), play: SaveFailed.play }
export const NewerPreviewOpen: Story = { ...newer(), play: PreviewOpen.play }

/** A draft that failed the checks offers a checked template, which only the manager takes. */
export const NewerTemplateOffered: Story = {
  ...newer({
    channel: channelled(({ nonce, generation }) => [
      { status: 'control', nonce, generation, state: 'template_available' },
    ])(true),
  }),
  play: async () => {
    await askForADraft()
    await sheetBody().findByRole('button', { name: 'Preview a checked template' })
    await expectFits({
      buttons: ['Dismiss', MORE],
      filled: null,
      message: /^The AI draft didn’t pass the checks\./,
    })
  },
}

export const NewerInterrupted: Story = {
  ...newer({ channel: channelled(() => [])() }),
  play: async () => {
    await askForADraft()
    await sheetBody().findByRole('button', { name: 'Reconnect' }, { timeout: 10_000 })
    await expectFits({
      buttons: ['Dismiss', MORE],
      filled: null,
      message: /^Drafting was interrupted\./,
    })
  },
}

const NEW_VERSION = 'c1b7e0de-6c1f-4f0e-9a43-0f5b1f0d7a11'
const NEW_REVIEW = 'The room was quiet on the second night. Thank you for moving us.'

/** The read behind the sheet brings a review that the customer changed meanwhile. */
function ReviewChangesMeanwhile(props: SheetProps) {
  const [changed, setChanged] = useState(false)
  const read = props.detailState.detail!
  const next = {
    ...read,
    reviewText: NEW_REVIEW,
    replyInputVersion: NEW_VERSION,
    replyEditor: editorRead(null, { replyInputVersion: NEW_VERSION }),
  }
  return (
    <>
      <InboxDetailSheet
        {...props}
        detailState={changed ? { ...props.detailState, detail: next } : props.detailState}
      />
      <button type="button" hidden onClick={() => setChanged(true)}>
        Change the review
      </button>
    </>
  )
}

/** The new review stands open over the words that answer the old one. */
export const NewerChangedReview: Story = {
  ...newer(unsaved),
  render: (args) => <ReviewChangesMeanwhile {...args} />,
  play: async () => {
    await write(OWN_WORDS)
    fireEvent.click(sheetBody().getByText('Change the review'))
    const keep = await sheetBody().findByRole('button', {
      name: 'I reviewed the changes',
    })
    const review = sheetBody().getByRole('group', { name: 'Customer review' })
    await expect(review).toHaveAttribute('open')
    await expect(review).toHaveTextContent(NEW_REVIEW)
    await expect(replyTextarea()).toHaveValue(OWN_WORDS)
    // Both choices fit on one line under the words, and a line of the reply under them.
    const latest = sheetBody().getByRole('button', { name: 'Use latest saved reply' })
    await atWindowSize({ width: 440, height: 956 }, async () => {
      setKeyboard(419)
      await waitFor(() => expect(sheetHeight()).toBe(419))
      const [a, b] = [keep, latest].map((button) => button.getBoundingClientRect())
      await expect(a!.top).toBe(b!.top)
      await expect(b!.right).toBeLessThanOrEqual(440 - 16)
    })
  },
}
