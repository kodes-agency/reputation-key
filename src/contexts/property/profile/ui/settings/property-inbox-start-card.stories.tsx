// The Google connection page's second card: where the Inbox of a property starts, in
// words, and the choice that moves it.
import type { Meta, StoryObj } from '@storybook/react'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import { PropertyInboxStartCard } from './property-inbox-start-card'

const PROPERTY_ID = '10000000-0000-4000-8000-000000000001'
const CHOICE = 'Reviews to include from before this property was added'

const saveInboxStart = fn(async (_input: unknown) => undefined)
const updateProperty = Object.assign(saveInboxStart, {
  isPending: false,
  error: null,
  isSuccess: false,
  data: null,
})

// Both moments fall on the next day at the property and on the day before in UTC.
const property = {
  id: PROPERTY_ID,
  timezone: 'Europe/Sofia',
  createdAt: new Date('2027-01-10T22:30:00.000Z'),
  inboxStartsAt: new Date('2026-12-11T22:00:00.000Z'),
  inboxHistory: null,
} as const

const meta = {
  title: 'Settings/PropertyInboxStartCard',
  component: PropertyInboxStartCard,
  parameters: { layout: 'padded' },
  args: { property, canEdit: true, updateProperty },
} satisfies Meta<typeof PropertyInboxStartCard>

export default meta
type Story = StoryObj<typeof meta>

/** The card reads no count, so a property without older reviews reads the same. */
export const StartsOnADate: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(
      canvas.getByRole('heading', { level: 2, name: 'Inbox start' }),
    ).toBeVisible()
    await expect(
      canvas.getByText(
        'The Inbox starts on December 12, 2026. A review from before that day that still needs a reply waits under Older, unless it was edited or reopened, or someone marked it escalated or urgent. You can still reply to it.',
      ),
    ).toBeVisible()
    const choice = canvas.getByRole('combobox', { name: CHOICE })
    await expect(choice).toHaveTextContent('Last 30 days')
    await expect(choice).toHaveAccessibleDescription(
      'This property was added on January 11, 2027.',
    )
    await expect(canvas.getByRole('button', { name: 'Save Inbox start' })).toBeDisabled()
  },
}

export const StartsOnADate320: Story = {
  parameters: { viewport: { defaultViewport: 'mobileNarrow' } },
  play: async ({ canvasElement }) => {
    await expect(canvasElement.scrollWidth).toBeLessThanOrEqual(canvasElement.clientWidth)
  },
}

export const ReviewsOfAnyDate: Story = {
  args: { property: { ...property, inboxStartsAt: null, inboxHistory: 'all' } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(
      canvas.getByText('Reviews of any date are in the Inbox. None are under Older.'),
    ).toBeVisible()
    await expect(canvas.queryByText(/The Inbox starts on/)).toBeNull()
    await expect(canvas.getByRole('combobox', { name: CHOICE })).toHaveTextContent(
      'All reviews',
    )
  },
}

export const SavesAnotherChoice: Story = {
  play: async ({ canvasElement }) => {
    saveInboxStart.mockClear()
    const canvas = within(canvasElement)
    const page = within(canvasElement.ownerDocument.body)

    await userEvent.click(canvas.getByRole('combobox', { name: CHOICE }))
    const options = await page.findAllByRole('option')
    await expect(options.map((option) => option.textContent)).toEqual([
      'Last 30 days',
      'Last 3 months',
      'Last 12 months',
      'All reviews',
    ])
    await userEvent.click(page.getByRole('option', { name: 'Last 3 months' }))
    // findBy: while the list is open the rest of the page is hidden from a role query.
    const save = await canvas.findByRole('button', { name: 'Save Inbox start' })
    await waitFor(() => expect(save).toBeEnabled())
    await userEvent.click(save)

    await waitFor(() => expect(saveInboxStart).toHaveBeenCalledOnce())
    await expect(saveInboxStart).toHaveBeenCalledWith({
      data: { propertyId: PROPERTY_ID, inboxHistory: '3_months' },
    })
  },
}

/** Without the right to edit, the date is there to read and nothing to change it with. */
export const ReadOnly: Story = {
  args: { canEdit: false },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(
      canvas.getByText(/^The Inbox starts on December 12, 2026\./),
    ).toBeVisible()
    await expect(
      canvas.getByText(
        'Ask an account admin or a manager of this property to change this.',
      ),
    ).toBeVisible()
    await expect(canvas.queryByRole('combobox')).toBeNull()
    await expect(canvas.queryByRole('button')).toBeNull()
  },
}
