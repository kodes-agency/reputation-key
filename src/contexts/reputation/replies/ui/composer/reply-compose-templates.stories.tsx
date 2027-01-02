// The reply box while its templates are read and loaded: what the manager can
// still do, what the box says, and the way back to a language that has any.
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import { ReplyCompose } from './reply-editor-compose'
import { FIRST, LIST, REF, TITLE } from './reviewed-library-fixtures'
import { expectReadable, heldAnswer, openMore } from './reply-tools.stories.play'
import { withRole } from '../../../../../../.storybook/AuthedRouterDecorator'

const TYPED = 'Thank you for staying with us.'
const loadedTemplate = {
  text: FIRST,
  replyLanguageTag: 'en-Latn',
  templateRef: REF,
  templateRevision: 3,
}

const meta: Meta<typeof ReplyCompose> = {
  title: 'Inbox/ReplyCompose/Templates',
  component: ReplyCompose,
  decorators: [withRole('PropertyManager')],
  parameters: { layout: 'padded' },
  args: {
    propertyId: '10000000-0000-4000-8000-000000000102',
    initialText: TYPED,
    initialLanguageTag: 'en-Latn',
    propertyDefaultReplyLanguage: 'en-Latn',
    reviewReplyLanguage: 'tr-Latn-TR',
    reviewLanguageReadiness: 'detectable',
    isSaving: false,
    isSubmitting: false,
    onSaveDraft: async () => undefined,
    onSubmit: async () => undefined,
    onGenerateSuggestion: fn(),
    onListTemplates: async () => LIST,
    onLoadTemplate: async () => loadedTemplate,
  },
}
export default meta
type Story = StoryObj<typeof ReplyCompose>

const text = (canvas: ReturnType<typeof within>) =>
  canvas.getByRole('textbox', { name: 'Public reply' })

/**
 * A review with stars only, whose saved draft is in a language the property no
 * longer writes in. No AI menu is drawn here, so the `Templates in` switch is
 * the one way to a language that has templates.
 */
export const SavedDraftInAnotherLanguageStillGetsATemplate: Story = {
  args: {
    initialText: 'Благодарим ви за оценката.',
    initialLanguageTag: 'bg-Cyrl',
    reviewReplyLanguage: null,
    reviewLanguageReadiness: 'no_review_text',
  },
  play: async ({ canvas }) => {
    const reason = 'Choose a supported reply language before loading a template.'
    expectReadable(canvas.getByText(reason))
    expect(canvas.queryByText(/drafting/i)).toBeNull()
    const template = canvas.getByRole('button', { name: 'Template' })
    expect(template).toHaveAttribute('aria-disabled', 'true')
    expect(template).toHaveAccessibleDescription(reason)

    const menu = await openMore(canvas)
    expect(menu.queryByText('No library templates for this review')).toBeNull()
    expect(menu.getByRole('menuitem', { name: 'Local safe template' })).toHaveAttribute(
      'aria-disabled',
      'true',
    )
    const languages = within(menu.getByRole('group', { name: 'Templates in' }))
    const english = languages.getByRole('menuitem', {
      name: 'English · property default',
    })
    expect(english).not.toHaveAttribute('aria-current')
    await userEvent.click(english)
    await userEvent.click(await menu.findByRole('menuitem', { name: TITLE }))

    await waitFor(() => expect(text(canvas)).toHaveValue(FIRST))
    expect(canvas.queryByText(reason)).toBeNull()
    await waitFor(() => expect(template).toBeEnabled())
    expect(template).not.toHaveAttribute('aria-disabled')
  },
}

const heldList = heldAnswer<typeof LIST>()

/**
 * The template list is read when More opens and when its language changes. The
 * manager can go on writing, or take the draft back, before it arrives.
 */
export const ReadingTheListLeavesTheBoxLive: Story = {
  args: { onListTemplates: heldList.request },
  play: async ({ canvas }) => {
    const field = text(canvas)
    const menu = await openMore(canvas)
    await menu.findByRole('menuitem', { name: 'Loading property templates…' })
    expect(field).toBeEnabled()
    expect(canvas.queryByText('Loading template…')).toBeNull()
    await waitFor(() => heldList.resolve(LIST))
    await userEvent.click(await menu.findByRole('menuitem', { name: TITLE }))
    await waitFor(() => expect(field).toHaveValue(FIRST))

    const again = await openMore(canvas)
    await userEvent.click(
      again.getByRole('menuitem', { name: 'Turkish · review language' }),
    )
    await again.findByRole('menuitem', { name: 'Loading property templates…' })
    expect(field).toBeEnabled()
    await userEvent.click(again.getByRole('menuitem', { name: 'Undo' }))
    await waitFor(() => expect(field).toHaveFocus())
    expect(field).toHaveValue(TYPED)
    await waitFor(() => heldList.resolve(LIST))
  },
}

const heldTemplate = heldAnswer<typeof loadedTemplate>()

/** A chosen template says in view that it is loading, and then that it failed. */
export const ChosenTemplateShowsItsLoadingAndItsFailure: Story = {
  args: { onLoadTemplate: heldTemplate.request },
  play: async ({ canvas }) => {
    const menu = await openMore(canvas)
    await userEvent.click(await menu.findByRole('menuitem', { name: TITLE }))
    expectReadable(await canvas.findByText('Loading template…'))
    expect(text(canvas)).toBeDisabled()

    await waitFor(() => heldTemplate.reject())
    expectReadable(
      await canvas.findByText('The template could not be loaded. Try again.'),
    )
    expect(canvas.queryByText('Loading template…')).toBeNull()
    expect(text(canvas)).toBeEnabled()
    expect(text(canvas)).toHaveValue(TYPED)
  },
}
