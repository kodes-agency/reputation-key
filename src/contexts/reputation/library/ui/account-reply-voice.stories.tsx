import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, within } from 'storybook/test'
import { PageHeader, PhoneBarContext } from '#/components/layout/page-header'
import { BUILTIN_REPLY_VOICE, resolveVoice } from '#/shared/reply-library/reply-voice'
import { AccountReplyVoicePanel } from './account-reply-voice'
import { storyAction } from './reply-library.stories.fixtures'

const account = {
  voice: resolveVoice(BUILTIN_REPLY_VOICE, null, null),
  version: 1,
  propertiesRevision: '1',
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
