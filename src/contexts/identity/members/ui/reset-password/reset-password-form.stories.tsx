// Reset password form stories.
// Unlike server-fn-backed forms, this one calls `mutation(value)` directly
// (no `{ data }` wrapper) because it wraps a client SDK call. Mock Actions
// cover every state without a live server.
import type { Meta, StoryObj } from '@storybook/react'
import { userEvent, within } from 'storybook/test'
import {
  pendingSubmission,
  resolveSubmission,
  successfulSubmission,
  expectEmailRequired,
} from '../auth-action.stories.fixtures'
import { mockAction } from '../../../../../../.storybook/mocks/mock-action'
import { AuthedRouterDecorator } from '../../../../../../.storybook/AuthedRouterDecorator'
import { ResetPasswordForm } from './reset-password-form'

const resolvingAction = mockAction(resolveSubmission)

const meta: Meta<typeof ResetPasswordForm> = {
  title: 'Identity/ResetPassword/ResetPasswordForm',
  component: ResetPasswordForm,
  tags: ['autodocs'],
  parameters: { layout: 'centered' },
  decorators: [AuthedRouterDecorator],
}
export default meta
type Story = StoryObj<typeof ResetPasswordForm>

export const Idle: Story = {
  args: { mutation: resolvingAction },
}

// Pending mutation: button shows the spinner + is disabled.
export const Submitting: Story = {
  args: {
    mutation: mockAction(pendingSubmission, { isPending: true }),
  },
}

// Server/SDK-rejected request — the banner above the button surfaces the message.
const accountMissing = new Error('No account found for that email')
export const MutationError: Story = {
  args: {
    mutation: mockAction(
      async () => {
        throw accountMissing
      },
      { error: accountMissing },
    ),
  },
}

// Submit an empty form → Zod schema marks the email field invalid.
export const ValidationError: Story = {
  args: { mutation: resolvingAction },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expectEmailRequired(canvas, /send reset link/i)
  },
}

const success = successfulSubmission(
  async (canvas) => {
    await userEvent.type(canvas.getByLabelText(/^email/i), 'user@example.com')
    await userEvent.click(canvas.getByRole('button', { name: /send reset link/i }))
  },
  { email: 'user@example.com' },
)
export const Success: Story = {
  args: { mutation: mockAction(success.submit) },
  play: success.play,
}
