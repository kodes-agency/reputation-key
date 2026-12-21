import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, within } from 'storybook/test'
import { Button } from '#/components/ui/button'
import type { ReplyLibraryTemplateDto } from '#/contexts/reputation/library/contracts'
import { ReplyTemplateEditor } from './reply-template-editor'
import { replyLibraryFixture, storyAction } from './reply-library.stories.fixtures'

const library = replyLibraryFixture()

function builtin(title: string): ReplyLibraryTemplateDto {
  const found = library.templates.find((template) => template.title === title)
  if (!found) throw new Error(`The built-in library has no "${title}" template.`)
  return found
}

const positiveReview = builtin('Positive review')
const threeStarsNoText = builtin('3 stars, no text')

const meta = {
  title: 'Property/Settings/Reply template editor',
  component: ReplyTemplateEditor,
  parameters: { layout: 'centered' },
  args: {
    propertyId: '10000000-0000-4000-8000-000000000101',
    propertyName: 'Harbor Hotel',
    propertyCount: 2,
    library,
    template: positiveReview,
    action: storyAction(library),
    trigger: <Button type="button">Open editor</Button>,
  },
} satisfies Meta<typeof ReplyTemplateEditor>

export default meta
type Story = StoryObj<typeof meta>

function page(canvasElement: HTMLElement) {
  return within(canvasElement.ownerDocument.body)
}

async function open(canvasElement: HTMLElement) {
  await userEvent.click(
    within(canvasElement).getByRole('button', { name: 'Open editor' }),
  )
  return page(canvasElement).findByRole('region', { name: 'Body preview' })
}

async function replaceReplyBody(canvasElement: HTMLElement, text: string) {
  await open(canvasElement)
  const textarea = await page(canvasElement).findByRole('textbox', {
    name: 'Reply body',
  })
  await userEvent.clear(textarea)
  // Braces start a key descriptor in user-event, so a doubled brace types one.
  await userEvent.type(textarea, text.replaceAll('{', '{{'))
  return page(canvasElement).getByRole('region', { name: 'Body preview' })
}

async function chooseStar(canvasElement: HTMLElement, label: string, star: number) {
  await userEvent.click(page(canvasElement).getByRole('combobox', { name: label }))
  await userEvent.click(
    await page(canvasElement).findByRole('option', { name: String(star) }),
  )
}

/** Edit shows the body Inbox loads, with no sample guest, greeting or signature. */
export const Clean: Story = {
  play: async ({ canvasElement }) => {
    const preview = await open(canvasElement)
    await expect(preview).toHaveTextContent(
      'Inbox loads just this body. You can edit the reply before sending.',
    )
    await expect(preview).not.toHaveTextContent('Maria')
    await expect(preview).not.toHaveTextContent('Harbor Hotel')
  },
}

/** "Add template" opens an empty editor; it once re-rendered forever (2026-10-30). */
export const AddTemplate: Story = {
  args: { template: null },
  play: async ({ canvasElement }) => {
    const preview = await open(canvasElement)
    await expect(preview).toHaveTextContent('No English wording yet.')
    await page(canvasElement).findByRole('textbox', { name: 'Reply body' })
  },
}

export const WithBlocks: Story = {
  play: async ({ canvasElement }) => {
    await replaceReplyBody(canvasElement, 'Book now for 20% off.')
  },
}

export const WithWarnings: Story = {
  play: async ({ canvasElement }) => {
    await replaceReplyBody(
      canvasElement,
      'We are thrilled that your feedback is important to us.',
    )
  },
}

/** Manual fields stay visible and marked; the visit word follows the property. */
export const IncompleteFields: Story = {
  play: async ({ canvasElement }) => {
    const preview = await replaceReplyBody(
      canvasElement,
      'Thank you for your {visit_word}. {staff_name} was glad to help with the {thing}.',
    )
    await expect(preview).toHaveTextContent(
      'Thank you for your visit. {staff_name} was glad to help with the {thing}.',
    )
    await expect(preview).toHaveTextContent(
      'Fill in or remove {staff_name} and {thing} in Inbox before sending.',
    )
  },
}

/** A written complaint at five stars previews as written: no closing, invitation or emoji. */
export const FiveStarComplaint: Story = {
  args: {
    template: null,
    library: replyLibraryFixture({
      voice: { ...library.voice, emojiMode: { value: 'positive', source: 'property' } },
    }),
  },
  play: async ({ canvasElement }) => {
    const body = 'We are sorry the room was noisy and will look into it.'
    const preview = await replaceReplyBody(canvasElement, body)
    await expect(preview).toHaveTextContent(body)
    await expect(preview).not.toHaveTextContent('see you again')
  },
}

/** Moving one end of the star range past the other moves the other end too. */
export const ChangingRange: Story = {
  play: async ({ canvasElement }) => {
    await open(canvasElement)
    await chooseStar(canvasElement, 'Stars to', 2)
    await expect(
      page(canvasElement).getByRole('combobox', { name: 'Stars from' }),
    ).toHaveTextContent('2')
    await chooseStar(canvasElement, 'Stars from', 3)
    await expect(
      page(canvasElement).getByRole('combobox', { name: 'Stars to' }),
    ).toHaveTextContent('3')
  },
}

/** Star-only wording comes from reviewed neutral choices for the whole range. */
export const ThreeStarRatingOnly: Story = {
  args: { template: threeStarsNoText },
  play: async ({ canvasElement }) => {
    const preview = await open(canvasElement)
    await expect(preview).toHaveTextContent(
      'This shows the body only. Inbox checks the actual rating and shows the complete reply before you load it.',
    )
    await expect(
      page(canvasElement).queryByRole('textbox', { name: 'Reply body' }),
    ).toBeNull()
    await expect(
      page(canvasElement).getByRole('combobox', { name: 'Reply body' }),
    ).toBeVisible()
  },
}
