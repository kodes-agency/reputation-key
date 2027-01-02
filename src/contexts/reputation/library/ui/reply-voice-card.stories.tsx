import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, within } from 'storybook/test'
import { mockAction } from '../../../../../.storybook/mocks/mock-action'
import { ReplyVoiceCard } from './reply-voice-card'
import {
  replyLibraryFixture,
  replyLibraryWithAccountDefaults,
  storyAction,
} from './reply-library.stories.fixtures'

const library = replyLibraryFixture()
const configured = replyLibraryWithAccountDefaults()

const meta = {
  title: 'Property/Settings/Reply voice card',
  component: ReplyVoiceCard,
  parameters: { layout: 'padded' },
  args: {
    propertyId: '10000000-0000-4000-8000-000000000101',
    propertyName: 'Harbor Hotel',
    propertyNames: ['Harbor Hotel'],
    library,
    action: storyAction(library),
    accountAction: storyAction(library),
  },
} satisfies Meta<typeof ReplyVoiceCard>

export default meta
type Story = StoryObj<typeof meta>

/** A single-property account still edits this property by default. */
export const Default: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(
      canvas.getByText('These settings apply to Harbor Hotel only.'),
    ).toBeInTheDocument()
    await expect(canvas.getByRole('button', { name: 'Save reply voice' })).toBeEnabled()
  },
}

export const FirstPropertyAfterSetup: Story = {
  args: {
    library: replyLibraryWithAccountDefaults({
      reviewedReplies: undefined,
      accountVoice: undefined,
    }),
    action: mockAction(fn(async () => configured)),
    accountAction: mockAction(fn(async () => configured)),
  },
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement)
    const signer = canvas.getByRole('textbox', { name: /^Who signs 1–3-star replies/u })
    await expect(signer).toHaveValue('Marco Diaz')
    await userEvent.clear(signer)
    await userEvent.type(signer, 'Nadia')
    await userEvent.click(canvas.getByRole('button', { name: 'Save reply voice' }))
    await expect(args.action).toHaveBeenCalledWith({
      data: {
        propertyId: args.propertyId,
        scope: 'property',
        expectedVersion: 3,
        set: { signerName: 'Nadia' },
        reset: [],
      },
    })
    await expect(args.accountAction).not.toHaveBeenCalled()
    await expect(canvas.getByRole('link', { name: 'All properties' })).toBeVisible()
    await expect(
      canvas.getByRole('button', { name: 'Use account defaults' }),
    ).toBeEnabled()
  },
}

export const ReadOnly: Story = {
  args: { library: replyLibraryFixture({ canManage: false }) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.queryByRole('radio', { name: 'Account defaults' })).toBeNull()
    await expect(canvas.queryByRole('button', { name: 'Save reply voice' })).toBeNull()
  },
}

/** An older server sends no account values, so account editing is not offered. */
export const WithoutAccountDefaults: Story = {
  args: { library: replyLibraryFixture({ accountVoice: undefined }) },
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).queryByRole('radio', { name: 'Account defaults' }),
    ).toBeNull()
  },
}

/** Account defaults show their own values and name what the property keeps. */
export const AccountDefaults: Story = {
  args: {
    propertyNames: ['Harbor Hotel', 'Beach Inn'],
    library: configured,
    action: storyAction(configured),
    accountAction: storyAction(configured),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(
      canvas.getByRole('textbox', { name: /^Who signs 1–3-star replies/u }),
    ).toHaveValue('Marco Diaz')
    await userEvent.click(canvas.getByRole('radio', { name: 'Account defaults' }))
    await expect(
      canvas.getByRole('textbox', { name: /^Who signs 1–3-star replies/u }),
    ).toHaveValue('Elena Park')
    await expect(
      canvas.getByText(/Harbor Hotel sets its own Signer, Español wording\./u),
    ).toBeInTheDocument()
    await expect(
      canvas.getByRole('button', { name: 'Review account defaults' }),
    ).toBeDisabled()
  },
}

/** Switching scope keeps each scope's unsaved edits. */
export const UnsavedEditsKept: Story = {
  args: AccountDefaults.args,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const signer = () =>
      canvas.getByRole('textbox', { name: /^Who signs 1–3-star replies/u })
    await userEvent.clear(signer())
    await userEvent.type(signer(), 'Nadia')
    await userEvent.click(canvas.getByRole('radio', { name: 'Account defaults' }))
    await expect(signer()).toHaveValue('Elena Park')
    await userEvent.click(canvas.getByRole('radio', { name: 'Harbor Hotel' }))
    await expect(signer()).toHaveValue('Nadia')
  },
}

/** The account save asks first and names every property it reaches. */
export const AccountConfirmation: Story = {
  args: AccountDefaults.args,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getByRole('radio', { name: 'Account defaults' }))
    const title = canvas.getByRole('textbox', { name: /^Signer title/u })
    await userEvent.clear(title)
    await userEvent.type(title, 'Director')
    await userEvent.click(canvas.getByRole('button', { name: 'Review account defaults' }))
    const dialog = within(await within(document.body).findByRole('alertdialog'))
    await expect(
      dialog.getByText('Harbor Hotel, Beach Inn, and any property added later'),
    ).toBeInTheDocument()
    await expect(dialog.getByText('Signer title')).toBeInTheDocument()
  },
}

/** Bulgarian wording is edited and previewed like English and Spanish. */
export const BulgarianPreview: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getByRole('radio', { name: 'Български' }))
    await expect(
      canvas.getAllByText('No sample template in Български.').length,
    ).toBeGreaterThan(0)
  },
}

/** In a narrow card the signer fields take one column. */
export const SignerFieldsStacked: Story = {
  decorators: [
    (Story) => (
      <div style={{ width: 460, maxWidth: '100%' }}>
        <Story />
      </div>
    ),
  ],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const name = canvas.getByRole('textbox', { name: /^Who signs 1–3-star replies/u })
    const title = canvas.getByRole('textbox', { name: /^Signer title/u })
    const first = name.getBoundingClientRect()
    const second = title.getBoundingClientRect()
    await expect(Math.abs(first.left - second.left)).toBeLessThanOrEqual(1)
    await expect(Math.abs(first.width - second.width)).toBeLessThanOrEqual(1)
  },
}
