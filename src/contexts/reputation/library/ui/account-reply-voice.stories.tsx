import type { Meta, StoryObj } from '@storybook/react-vite'
import { useRouterState } from '@tanstack/react-router'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { withRole } from '../../../../../.storybook/AuthedRouterDecorator'
import { keepEditing } from '../../../../../.storybook/play-helpers'
import { PageHeader, PhoneBarContext } from '#/components/layout/page-header'
import { BUILTIN_REPLY_VOICE, resolveVoice } from '#/shared/reply-library/reply-voice'
import { AccountReplyVoicePanel } from './account-reply-voice'
import { storyAction } from './reply-library.stories.fixtures'

const account = {
  voice: resolveVoice(BUILTIN_REPLY_VOICE, null, null),
  version: 1,
  propertiesRevision: 'a'.repeat(64),
  properties: [
    {
      id: '10000000-0000-4000-8000-000000000101',
      name: 'Harbor Hotel',
      fields: [],
      languages: [],
    },
  ],
}

const meta = {
  title: 'Settings/Account reply voice',
  component: AccountReplyVoicePanel,
  parameters: { layout: 'padded' },
  args: { account, action: storyAction(account), propertyId: undefined },
} satisfies Meta<typeof AccountReplyVoicePanel>

export default meta
type Story = StoryObj<typeof meta>

/** The phone bar takes over a title-only header, which must then leave no gap behind. */
export const UnderThePhoneBar: Story = {
  render: (args) => (
    <PhoneBarContext value>
      <div data-testid="page" className="flow-root">
        <PageHeader title="Reply voice" />
        <AccountReplyVoicePanel {...args} />
      </div>
    </PhoneBarContext>
  ),
  parameters: { viewport: { defaultViewport: 'mobileStaff' } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const summary = canvas.getByText('One property follows these defaults.')
    const first = summary.closest('[data-slot="alert"]')
    await expect(first).not.toBeNull()
    await expect(first?.getBoundingClientRect().top).toBe(
      canvas.getByTestId('page').getBoundingClientRect().top,
    )
  },
}

function Address() {
  return <p>At {useRouterState({ select: ({ location }) => location.pathname })}</p>
}

const PROPERTY_PAGE = '/properties/10000000-0000-4000-8000-000000000101/settings/replies'

/** Opens the page with a way out of it, and helpers for the two fields a person types in. */
const leaving = {
  args: { propertyId: account.properties[0]!.id },
  decorators: [withRole('AccountAdmin', { at: '/settings/reply-voice' })],
  render: (args) => (
    <>
      <AccountReplyVoicePanel {...args} />
      <Address />
    </>
  ),
} satisfies Partial<Story>

const page = (canvasElement: HTMLElement) => {
  const canvas = within(canvasElement)
  const body = within(canvasElement.ownerDocument.body)
  return {
    canvas,
    body,
    leave: () => userEvent.click(canvas.getByRole('link', { name: 'This property' })),
    leftThePage: () =>
      waitFor(() => expect(canvas.getByText(`At ${PROPERTY_PAGE}`)).toBeVisible()),
  }
}

/** Leaving asks about a change that Save would send. */
export const LeavingAsksAboutASavableChange: Story = {
  ...leaving,
  play: async ({ canvasElement }) => {
    const { canvas, leave } = page(canvasElement)
    await userEvent.click(canvas.getByRole('switch', { name: 'Greet by first name' }))
    await expect(canvas.getByRole('button', { name: 'Check changes' })).toBeEnabled()
    await leave()
    await keepEditing(canvasElement)
    await expect(canvas.getByText('At /settings/reply-voice')).toBeVisible()
  },
}

/** Emoji turned on, edited and turned off again change no reply: nothing to ask about. */
export const LeavingAfterAnUndoneChangeDoesNotAsk: Story = {
  ...leaving,
  play: async ({ canvasElement }) => {
    const { canvas, body, leave, leftThePage } = page(canvasElement)
    await userEvent.click(canvas.getByRole('button', { name: 'More options' }))
    const emoji = canvas.getByRole('combobox', { name: 'Emoji' })
    await userEvent.click(emoji)
    await userEvent.click(
      await body.findByRole('option', { name: 'In positive replies' }),
    )
    await userEvent.type(canvas.getByRole('textbox', { name: 'Emoji choices' }), ' 🌊')
    // The closed list takes the first letters of a choice.
    emoji.focus()
    await userEvent.keyboard('Of')
    await waitFor(() => expect(emoji).toHaveTextContent('Off'))
    await expect(canvas.getByRole('button', { name: 'Check changes' })).toBeDisabled()
    await leave()
    await leftThePage()
  },
}

/** A space or an empty line alone is not wording, so there is nothing to save or to ask. */
export const LeavingAfterATypedSpaceDoesNotAsk: Story = {
  ...leaving,
  play: async ({ canvasElement }) => {
    const { canvas, leave, leftThePage } = page(canvasElement)
    await userEvent.click(canvas.getByRole('button', { name: 'Own wording' }))
    await userEvent.type(
      canvas.getByRole('textbox', { name: 'Closings for 3 stars' }),
      ' {Enter}',
    )
    await expect(canvas.getByRole('button', { name: 'Check changes' })).toBeDisabled()
    // What was typed can still be put back.
    await expect(canvas.getByRole('button', { name: 'Reset' })).toBeVisible()
    await leave()
    await leftThePage()
  },
}
