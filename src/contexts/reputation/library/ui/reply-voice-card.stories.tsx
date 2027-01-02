import type { Meta, StoryObj } from '@storybook/react-vite'
import { useRouterState } from '@tanstack/react-router'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import { withRole } from '../../../../../.storybook/AuthedRouterDecorator'
import { mockAction } from '../../../../../.storybook/mocks/mock-action'
import { keepEditing } from '../../../../../.storybook/play-helpers'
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
    await userEvent.click(canvas.getByRole('button', { name: 'More options' }))
    await expect(
      canvas.getByRole('textbox', { name: /^Short name for signatures/u }),
    ).toHaveAccessibleDescription(
      'Leave empty to use the public display name, or the property name while no public name is saved.',
    )
    const save = canvas.getByRole('button', { name: 'Save reply voice' })
    await expect(save).toBeDisabled()
    await userEvent.type(
      canvas.getByRole('textbox', { name: /^Who signs 1–3-star replies/u }),
      'Nadia',
    )
    await waitFor(() => expect(save).toBeEnabled())
    await userEvent.click(await canvas.findByRole('button', { name: 'Reset' }))
    await waitFor(() => expect(save).toBeDisabled())
  },
}

const SHORT_NAME = { name: /^Short name for signatures/u }
/** What the server sends with reviewed replies, here with a saved public display name. */
const scenarioFacts = { propertyName: 'Harborline Hotel', languageTag: 'en-Latn' }

/** Replies sign with the public name here, so that name stands everywhere a signature is shown. */
export const SignsWithThePublicDisplayName: Story = {
  args: { library: replyLibraryFixture({ scenarioFacts }) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(
      canvas.getByText(/^Leave empty to sign as “Harborline Hotel Management”/u),
    ).toBeVisible()
    await expect(
      canvas.getByText('Positive replies are signed “Harborline Hotel Team”.'),
    ).toBeVisible()
    await expect(canvas.getByText('Harborline Hotel Team')).toBeVisible()
    await userEvent.click(canvas.getByRole('button', { name: 'More options' }))
    const shortName = canvas.getByRole('textbox', SHORT_NAME)
    await expect(shortName).toHaveAttribute('placeholder', 'Harborline Hotel')
    // The settings themselves still belong to the property, under its own name.
    await expect(
      canvas.getByText('These settings apply to Harbor Hotel only.'),
    ).toBeVisible()

    await userEvent.type(shortName, 'Harborline')
    await expect(canvas.getByText('Harborline Team')).toBeVisible()
  },
}

/** A reader sees the same name as the person who can change it. */
export const ReadOnlySignsWithThePublicDisplayName: Story = {
  args: { library: replyLibraryFixture({ scenarioFacts, canManage: false }) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByText('Harborline Hotel')).toBeVisible()
    await expect(canvas.getByText('Harborline Hotel Management')).toBeVisible()
    await expect(canvas.queryByText(/Harbor Hotel (Management|Team)/u)).toBeNull()
  },
}

/** Without reviewed replies the property name signs, and the help names nothing else. */
export const SignsWithThePropertyName: Story = {
  args: { library: replyLibraryFixture({ reviewedReplies: undefined }) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByText('Harbor Hotel Team')).toBeVisible()
    await userEvent.click(canvas.getByRole('button', { name: 'More options' }))
    await expect(canvas.getByRole('textbox', SHORT_NAME)).toHaveAccessibleDescription(
      'Leave empty to use the property name.',
    )
  },
}

function Address() {
  return <p>At {useRouterState({ select: ({ location }) => location.pathname })}</p>
}

/** Leaving asks only about what Save would save: a space alone is nothing. */
export const LeavingAsksOnlyAboutASavableChange: Story = {
  args: { library: replyLibraryFixture({ accountVoice: undefined }) },
  decorators: [withRole('AccountAdmin', { at: '/properties/1/settings/replies' })],
  render: (args) => (
    <>
      <ReplyVoiceCard {...args} />
      <Address />
    </>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const signer = canvas.getByRole('textbox', { name: /^Who signs 1–3-star replies/u })
    const leave = () =>
      userEvent.click(canvas.getByRole('link', { name: 'All properties' }))

    await userEvent.type(signer, 'Nadia')
    await leave()
    await keepEditing(canvasElement)
    await expect(canvas.getByText('At /properties/1/settings/replies')).toBeVisible()

    await userEvent.clear(signer)
    await userEvent.type(signer, ' ')
    await expect(canvas.getByRole('button', { name: 'Save reply voice' })).toBeDisabled()
    await leave()
    await waitFor(() =>
      expect(canvas.getByText('At /settings/reply-voice')).toBeVisible(),
    )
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
    const save = canvas.getByRole('button', { name: 'Save reply voice' })
    await expect(save).toBeDisabled()
    await userEvent.clear(signer)
    await userEvent.type(signer, 'Nadia')
    await userEvent.click(save)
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
    await userEvent.click(canvas.getByRole('button', { name: 'Use account defaults' }))
    await expect(await within(document.body).findByRole('alertdialog')).toHaveTextContent(
      'Its short name for signatures, signer, contact and templates stay the same.',
    )
  },
}

export const ReadOnly: Story = {
  args: { library: replyLibraryFixture({ canManage: false }) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.queryByRole('radio', { name: 'Account defaults' })).toBeNull()
    await expect(canvas.queryByRole('button', { name: 'Save reply voice' })).toBeNull()
    await expect(canvas.getByText('Name in signatures')).toBeVisible()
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

/** The greeting, signature and contact come first; folding the rest loses no edit. */
export const MoreOptionsHoldsTheRest: Story = {
  args: { library: configured },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const more = canvas.getByRole('button', { name: 'More options' })
    const firstName = () =>
      canvas.queryByRole('switch', { name: /^Greet reviewers by first name/u })
    const rest = () => [
      firstName(),
      canvas.queryByRole('textbox', { name: /^Short name for signatures/u }),
      canvas.queryByRole('radiogroup', { name: 'Emoji' }),
      canvas.queryByRole('combobox', { name: 'Visit word' }),
      canvas.queryByRole('switch', { name: /^Health business privacy mode/u }),
      canvas.queryByRole('button', { name: 'Wording' }),
    ]
    await expect(rest().filter(Boolean)).toEqual([])
    await userEvent.click(more)
    for (const control of rest()) await expect(control).toBeVisible()

    await userEvent.click(canvas.getByRole('switch', { name: /^Greet reviewers/u }))
    await expect(firstName()).not.toBeChecked()
    await userEvent.click(more)
    await expect(firstName()).toBeNull()
    await userEvent.click(more)
    await expect(firstName()).not.toBeChecked()

    const preview = within(canvas.getByRole('radiogroup', { name: 'Preview review' }))
    await expect(preview.getByRole('radio', { name: '5 stars' })).toBeChecked()
    await userEvent.click(preview.getByRole('radio', { name: '1 star' }))
    await expect(canvas.getByText(/Marco Diaz/u)).toBeVisible()
    await expect(canvas.getByText(/guests@harbor\.example/u)).toBeVisible()
    await userEvent.click(preview.getByRole('radio', { name: '5 stars' }))
    await expect(canvas.queryByText(/Marco Diaz/u)).toBeNull()
    await expect(canvas.queryByText(/guests@harbor\.example/u)).toBeNull()
  },
}

/** The names of the three samples are short enough for one line on a phone. */
export const PreviewSamplesOnOneLine: Story = {
  parameters: { viewport: { defaultViewport: 'mobileStaff' } },
  play: async ({ canvasElement }) => {
    const samples = within(
      within(canvasElement).getByRole('radiogroup', { name: 'Preview review' }),
    ).getAllByRole('radio')
    await expect(samples).toHaveLength(3)
    const tops = samples.map((sample) => Math.round(sample.getBoundingClientRect().top))
    await expect(new Set(tops).size).toBe(1)
  },
}

/** An emoji set that blocks the save stays in view until it is fixed. */
export const InvalidEmojiKeepsOptionsOpen: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const more = canvas.getByRole('button', { name: 'More options' })
    await userEvent.click(more)
    await userEvent.click(canvas.getByRole('radio', { name: 'In positive replies' }))
    const emoji = canvas.getByRole('textbox', { name: 'Property emoji' })
    await userEvent.clear(emoji)
    await userEvent.type(emoji, '🌊 ⛵ 🌞 🐚 🏖️ ⚓')
    await userEvent.click(more)
    await expect(canvas.getByText('Use no more than five emoji.')).toBeVisible()
    await expect(canvas.getByRole('button', { name: 'Save reply voice' })).toBeDisabled()
    await userEvent.clear(emoji)
    await expect(emoji).toBeVisible()
    await userEvent.click(more)
    await expect(canvas.queryByRole('textbox', { name: 'Property emoji' })).toBeNull()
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
