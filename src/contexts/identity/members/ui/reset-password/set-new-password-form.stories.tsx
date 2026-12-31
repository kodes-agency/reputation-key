import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, within } from 'storybook/test'
import {
  pendingSubmission,
  resolveSubmission,
  successfulSubmission,
  expectNativePost,
} from '../auth-action.stories.fixtures'
import { mockAction } from '../../../../../../.storybook/mocks/mock-action'
import { AuthedRouterDecorator } from '../../../../../../.storybook/AuthedRouterDecorator'
import { SetNewPasswordForm } from './set-new-password-form'

const resolvingAction = mockAction(resolveSubmission)

const meta = {
  title: 'Identity/ResetPassword/SetNewPasswordForm',
  component: SetNewPasswordForm,
  tags: ['autodocs'],
  parameters: { layout: 'centered' },
  decorators: [AuthedRouterDecorator],
} satisfies Meta<typeof SetNewPasswordForm>

export default meta
type Story = StoryObj<typeof meta>

export const Idle: Story = {
  args: { mutation: resolvingAction },
  play: expectNativePost,
}

export const SeparateVisibility: Story = {
  args: { mutation: resolvingAction },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const password = canvas.getByLabelText('New password')
    const confirmation = canvas.getByLabelText('Confirm password')
    await userEvent.click(canvas.getByRole('button', { name: 'Show confirmation' }))
    expect(password).toHaveAttribute('type', 'password')
    expect(confirmation).toHaveAttribute('type', 'text')
    await userEvent.click(canvas.getByRole('button', { name: 'Hide confirmation' }))
    await userEvent.click(canvas.getByRole('button', { name: 'Show new password' }))
    expect(password).toHaveAttribute('type', 'text')
    expect(confirmation).toHaveAttribute('type', 'password')
  },
}

export const Submitting: Story = {
  args: {
    mutation: mockAction(pendingSubmission, { isPending: true }),
  },
}

export const MutationError: Story = {
  args: {
    mutation: mockAction(async () => undefined, {
      error: new Error('This reset link is invalid or expired.'),
    }),
  },
}

async function saveNewPassword(
  canvas: ReturnType<typeof within>,
  password: string,
  confirmation = password,
) {
  await userEvent.type(canvas.getByLabelText(/^new password/i), password)
  await userEvent.type(canvas.getByLabelText(/^confirm password/i), confirmation)
  await userEvent.click(canvas.getByRole('button', { name: /save new password/i }))
}

export const PasswordTooShort: Story = {
  args: { mutation: resolvingAction },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await saveNewPassword(canvas, 'short')
    expect(
      await canvas.findByText(/password must be at least 8 characters/i),
    ).toBeInTheDocument()
  },
}

export const PasswordMismatch: Story = {
  args: { mutation: resolvingAction },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await saveNewPassword(canvas, 'correct-password', 'different-password')
    expect(await canvas.findByText(/passwords do not match/i)).toBeInTheDocument()
  },
}

const success = successfulSubmission(
  (canvas) => saveNewPassword(canvas, 'new-password-123'),
  { newPassword: 'new-password-123', confirmPassword: 'new-password-123' },
)
export const Success: Story = {
  args: { mutation: mockAction(success.submit) },
  play: success.play,
}
