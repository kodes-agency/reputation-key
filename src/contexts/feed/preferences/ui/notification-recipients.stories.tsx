import type { Meta, StoryObj } from '@storybook/react'
import { expect } from 'storybook/test'
import { PrivateFeedbackRecipients } from './notification-recipients'

const meta = {
  title: 'Settings/Private feedback recipients',
  component: PrivateFeedbackRecipients,
  args: {
    feedback: {
      status: 'ready',
      portals: [
        { portalId: 'desk', name: 'Front desk', recipients: 'Riley Chen' },
        { portalId: 'door', name: 'Entrance', recipients: 'You' },
      ],
    },
  },
} satisfies Meta<typeof PrivateFeedbackRecipients>

export default meta
type Story = StoryObj<typeof meta>

/** As on Team, where the list is one row until someone asks for it. */
export const StartsClosed: Story = {
  args: { defaultOpen: false },
  play: async ({ canvas, userEvent }) => {
    const row = canvas.getByRole('button', { name: 'Private feedback by portal (2)' })
    await expect(canvas.queryByText('Riley Chen')).toBeNull()
    await userEvent.click(row)
    await expect(canvas.getByText('Riley Chen')).toBeVisible()
  },
}
