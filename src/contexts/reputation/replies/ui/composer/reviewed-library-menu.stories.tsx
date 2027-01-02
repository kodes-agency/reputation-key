// The reviewed template menu (property-reply-voice, D: "Review the wording
// before saving"). Each story mounts a real reviewed editor on fakes, so the
// assertions are on the exact server calls: a list read, a preview read, and a
// load only after the manager confirms the words shown.
import { useState, useSyncExternalStore } from 'react'
import type { Meta, StoryObj } from '@storybook/react'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import type { InboxItemDetailResult } from '#/contexts/reputation/public-api'
import type { ReplyLanguageChoices } from '#/contexts/reputation/replies/ui/use-reply-composer'
import type {
  ListReplyTemplatesInput,
  LoadReplyTemplateInput,
} from '../../../library/contracts'
import { RowActionsMenu } from '#/components/ui/row-actions-menu'
import { replyLanguageOptions } from './reply-language-options'
import { createReviewedDraftEditor } from './reviewed-draft-editor'
import type { ReviewedBase } from './reviewed-acknowledgement'
import type { ReviewedEditorActions } from './reviewed-editor-actions'
import { editorRead, pair, savedReply, scope } from './reviewed-editor-fixtures'
import {
  chooseFromMore,
  closeMenu,
  expectReadable,
  heldAnswer,
  openMore,
} from './reply-tools.stories.play'
import { LibraryStatusLine, useReviewedLibraryMenu } from './reviewed-library-menu'
import { withRole } from '../../../../../../.storybook/AuthedRouterDecorator'

import {
  REF,
  TITLE,
  FIRST,
  SECOND,
  LIST,
  loadedFrom,
  preview,
} from './reviewed-library-fixtures'
const TARGET = { kind: 'review_language' } as const

type Spies = Readonly<{
  list: (input: ListReplyTemplatesInput) => void
  load: (input: LoadReplyTemplateInput) => void
  onStart: () => void
  onLoaded: () => void
}>

type HarnessProps = Spies &
  Readonly<{
    /** The answer to a load: a saved acknowledgement, or a refusal. */
    refuseLoad: boolean
    unfinished: string[]
    /** Runs before a wording is returned, to hold or refuse it. */
    beforePreview: () => Promise<void>
    disabled: boolean
    /** A property language other than the review's English adds the switch. */
    propertyTag: string
    onLanguage: (tag: string) => void
  }>

function useFakeEditor(props: HarnessProps) {
  const [editor] = useState(() => {
    const reply = savedReply()
    let current: ReviewedBase = { screen: editorRead(reply), reply }
    const actions = {
      refresh: async () =>
        ({
          item: {
            sourceId: scope.reviewId,
            propertyId: scope.propertyId,
            sourceType: 'review',
          },
          reply: current.reply,
          replyDraftingAvailable: false,
          replyEditor: current.screen,
          replyInputVersion: current.screen.replyInputVersion,
        }) as InboxItemDetailResult,
      acknowledge: (_before, saved) => {
        current = { screen: editorRead(saved), reply: saved }
      },
      list: async (input) => {
        props.list(input)
        if (!('kind' in input)) return LIST
        await props.beforePreview()
        return input.excludeWordingKeys?.length
          ? preview('w2', SECOND)
          : preview('w1', FIRST, props.unfinished)
      },
      load: async (command) => {
        props.load(command)
        if (props.refuseLoad) throw Error('The reply changed.')
        return loadedFrom(command)
      },
    } as Partial<ReviewedEditorActions> as ReviewedEditorActions
    return { store: createReviewedDraftEditor(current, () => actions), actions }
  })
  return editor
}

function Harness(props: HarnessProps) {
  const { store, actions } = useFakeEditor(props)
  const state = useSyncExternalStore(store.subscribe, store.read, store.read)
  const languageChoices: ReplyLanguageChoices = {
    options: replyLanguageOptions({
      propertyTag: props.propertyTag,
      reviewTag: 'en-Latn',
      savedTag: null,
      reviewLanguageReadiness: 'detectable',
    }),
    selectedTag: 'en-Latn',
    isAutoDetecting: false,
    isReviewLanguageRecorded: true,
    updateLanguage: (tag) => {
      props.onLanguage(tag)
      return { draft: { text: state.text, languageTag: 'en-Latn' }, target: TARGET }
    },
  }
  const library = useReviewedLibraryMenu({
    editor: store,
    state,
    actions,
    disabled: props.disabled,
    languageChoices,
    reviewLanguageReadiness: 'detectable',
    target: TARGET,
    onStart: props.onStart,
    onLoaded: props.onLoaded,
  })
  return (
    <div className="grid gap-3">
      <RowActionsMenu
        name="this reply"
        triggerLabel="More"
        variant="outline"
        width="wide"
        onOpenChange={(open) => {
          if (open) library.openList()
        }}
      >
        {library.items}
      </RowActionsMenu>
      {library.confirmation}
      <LibraryStatusLine status={library.status} />
      <p data-testid="draft">{state.text}</p>
    </div>
  )
}

const meta: Meta<typeof Harness> = {
  title: 'Inbox/Composer/Reviewed template menu',
  component: Harness,
  decorators: [withRole('PropertyManager')],
  parameters: { layout: 'padded' },
  args: {
    refuseLoad: false,
    unfinished: [],
    beforePreview: async () => undefined,
    disabled: false,
    propertyTag: 'en-Latn',
    onLanguage: fn(),
    list: fn(),
    load: fn(),
    onStart: fn(),
    onLoaded: fn(),
  },
}
export default meta
type Story = StoryObj<typeof meta>

const page = () => within(document.body)

async function openPreview(canvasElement: HTMLElement) {
  await chooseFromMore(within(canvasElement), TITLE)
  return page().findByRole('alertdialog')
}

const closed = () => waitFor(() => expect(page().queryByRole('alertdialog')).toBeNull())

async function confirmTemplateLoad(dialog: HTMLElement, load: Spies['load']) {
  await userEvent.click(within(dialog).getByRole('button', { name: 'Load template' }))
  await closed()
  await expect(load).toHaveBeenCalledOnce()
}

/** The exact words are shown; one confirmation loads them once. */
export const ConfirmLoadsOnce: Story = {
  play: async ({ args, canvasElement }) => {
    const dialog = await openPreview(canvasElement)
    await expect(within(dialog).getByText(FIRST)).toBeVisible()
    await expect(args.onStart).toHaveBeenCalledOnce()
    await expect(args.load).not.toHaveBeenCalled()
    await confirmTemplateLoad(dialog, args.load)
    await expect(args.load).toHaveBeenCalledWith(
      expect.objectContaining({
        templateId: REF,
        expectedReply: pair,
        reviewed: expect.objectContaining({ wordingKey: 'w1' }),
      }),
    )
    await waitFor(() => expect(args.onLoaded).toHaveBeenCalledOnce())
    await expect(within(canvasElement).getByTestId('draft')).toHaveTextContent(FIRST)
    await expect(within(canvasElement).getByRole('status')).toHaveTextContent(
      `Template loaded: ${TITLE}`,
    )
  },
}

/** Opening, previewing and cancelling never write. */
export const CancelWritesNothing: Story = {
  play: async ({ args, canvasElement }) => {
    const dialog = await openPreview(canvasElement)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await closed()
    await expect(args.load).not.toHaveBeenCalled()
    await expect(within(canvasElement).getByTestId('draft')).toHaveTextContent(
      'My original draft',
    )
  },
}

/** Another wording excludes the one shown and loads with that exclusion. */
export const AnotherWording: Story = {
  play: async ({ args, canvasElement }) => {
    const dialog = await openPreview(canvasElement)
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Show another wording' }),
    )
    await expect(await within(dialog).findByText(SECOND)).toBeVisible()
    await expect(args.list).toHaveBeenLastCalledWith(
      expect.objectContaining({ kind: 'preview_library', excludeWordingKeys: ['w1'] }),
    )
    await confirmTemplateLoad(dialog, args.load)
    await expect(args.load).toHaveBeenCalledWith(
      expect.objectContaining({ excludeWordingKeys: ['w1'] }),
    )
  },
}

/** A manual field stays flagged in the preview before anything is saved. */
export const UnfinishedField: Story = {
  args: { unfinished: ['Guest name'] },
  play: async ({ canvasElement }) => {
    const dialog = await openPreview(canvasElement)
    await expect(within(dialog).getByText('Fill these in before you send')).toBeVisible()
    await expect(within(dialog).getByText('Guest name')).toBeVisible()
  },
}

/** A refused load closes the preview and is never sent again. */
export const RefusedLoadIsNotReplayed: Story = {
  args: { refuseLoad: true },
  play: async ({ args, canvasElement }) => {
    const dialog = await openPreview(canvasElement)
    await confirmTemplateLoad(dialog, args.load)
    await expect(args.onLoaded).not.toHaveBeenCalled()
    await expect(within(canvasElement).getByRole('status')).toHaveTextContent(
      /was not loaded/u,
    )
  },
}

const heldPreview = heldAnswer<void>()

/** A chosen template says in view that it is loading until its wording opens. */
export const ChosenTemplateShowsItIsLoading: Story = {
  args: { beforePreview: heldPreview.request },
  play: async ({ canvas, canvasElement }) => {
    await chooseFromMore(canvas, TITLE)
    expectReadable(await canvas.findByText('Loading template…'))
    await waitFor(() => heldPreview.resolve())
    await expect(
      within(await page().findByRole('alertdialog')).getByText(FIRST),
    ).toBeVisible()
    await expect(within(canvasElement).queryByText('Loading template…')).toBeNull()
  },
}

/** A wording that could not be read says so in view, and nothing is loaded. */
export const FailedPreviewIsInView: Story = {
  args: {
    beforePreview: async () => {
      throw Error('The library is unavailable.')
    },
  },
  play: async ({ args, canvas }) => {
    await chooseFromMore(canvas, TITLE)
    expectReadable(
      await canvas.findByText('The preview is unavailable. Check the latest templates.'),
    )
    await expect(page().queryByRole('alertdialog')).toBeNull()
    await expect(args.load).not.toHaveBeenCalled()
  },
}

/**
 * While a draft is being written the languages wait like the templates under
 * them: changing one would cancel that draft without saying so.
 */
export const LanguagesWaitWithTheTemplates: Story = {
  args: { disabled: true, propertyTag: 'bg-Cyrl' },
  play: async ({ args, canvas }) => {
    const menu = await openMore(canvas)
    const languages = within(menu.getByRole('group', { name: 'Templates in' }))
    for (const language of languages.getAllByRole('menuitemradio'))
      await expect(language).toHaveAttribute('aria-disabled', 'true')
    await expect(await menu.findByRole('menuitem', { name: TITLE })).toHaveAttribute(
      'aria-disabled',
      'true',
    )
    await userEvent.click(
      languages.getByRole('menuitemradio', { name: 'Bulgarian · property default' }),
      { pointerEventsCheck: 0 },
    )
    await expect(args.onLanguage).not.toHaveBeenCalled()
    await closeMenu()
  },
}
