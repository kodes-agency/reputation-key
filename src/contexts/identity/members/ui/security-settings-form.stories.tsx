// Security settings form stories — change-password form.
// The component receives a single `changePassword` Action prop; stories build
// mock Actions to cover idle / submitting / mutation-error. Success is visible:
// `onSubmit` calls `form.reset()`, so the password fields clear.
import type { Meta, StoryObj } from '@storybook/react'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import {
  pendingSubmission,
  resolveSubmission,
  expectNativePost,
} from './auth-action.stories.fixtures'
import { mockAction } from '../../../../../.storybook/mocks/mock-action'
import { SecuritySettingsForm } from './security-settings-form'

const resolvingAction = mockAction(resolveSubmission)

const meta: Meta<typeof SecuritySettingsForm> = {
  title: 'Identity/SecuritySettingsForm',
  component: SecuritySettingsForm,
  tags: ['autodocs'],
  parameters: { layout: 'centered' },
}
export default meta
type Story = StoryObj<typeof SecuritySettingsForm>

export const Idle: Story = {
  args: { changePassword: resolvingAction },
  play: expectNativePost,
}

export const RevealIndependently: Story = {
  args: { changePassword: resolvingAction },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const current = canvas.getByLabelText('Current password')
    await userEvent.type(current, 'saved-password')
    await userEvent.tab()
    expect(canvas.getByRole('button', { name: 'Show current password' })).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    expect(current).toHaveAttribute('type', 'text')
    expect(canvas.getByLabelText('New password')).toHaveAttribute('type', 'password')
    expect(canvas.getByLabelText('Confirm new password')).toHaveAttribute(
      'type',
      'password',
    )
    await userEvent.keyboard(' ')
    expect(current).toHaveAttribute('type', 'password')
    expect(current).toHaveValue('saved-password')
  },
}

export const Submitting: Story = {
  args: {
    changePassword: mockAction(pendingSubmission, { isPending: true }),
  },
}

const wrongPassword = new Error('Current password is incorrect')
export const MutationError: Story = {
  args: {
    changePassword: mockAction(
      async () => {
        throw wrongPassword
      },
      { error: wrongPassword },
    ),
  },
}

export const ValidationError: Story = {
  args: { changePassword: resolvingAction },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.type(canvas.getByLabelText('Current password'), 'oldpass123')
    await userEvent.click(canvas.getByRole('button', { name: /update password/i }))
    for (const message of [
      /password must be at least 8 characters/i,
      /please confirm your password/i,
    ])
      expect(await canvas.findByText(message)).toBeInTheDocument()
  },
}

async function updatePassword(canvas: ReturnType<typeof within>, confirmation: string) {
  await userEvent.type(canvas.getByLabelText(/^current password$/i), 'oldpass123')
  await userEvent.type(canvas.getByLabelText(/^new password$/i), 'newpass123')
  await userEvent.type(canvas.getByLabelText(/confirm new password/i), confirmation)
  await userEvent.click(canvas.getByRole('button', { name: /update password/i }))
}

// New + confirm mismatch → the schema refinement surfaces "Passwords do not match".
export const PasswordMismatch: Story = {
  args: { changePassword: resolvingAction },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await updatePassword(canvas, 'differentpass')
    expect(await canvas.findByText(/passwords do not match/i)).toBeInTheDocument()
  },
}

// A refused attempt leaves errors behind, also on fields the person fills in later or
// puts right from another field. Save follows the values, never those old errors.
const recoveredPassword = fn(resolveSubmission)
export const RecoversAfterARefusedAttempt: Story = {
  args: { changePassword: mockAction(recoveredPassword) },
  play: async ({ canvasElement }) => {
    recoveredPassword.mockClear()
    const canvas = within(canvasElement)
    const save = canvas.getByRole('button', { name: /update password/i })
    const current = canvas.getByLabelText('Current password')
    await userEvent.type(current, 'oldpass123')
    await userEvent.click(save)
    await canvas.findByText(/please confirm your password/i)
    await userEvent.clear(current)
    await waitFor(() => expect(save).toBeDisabled())

    await updatePassword(canvas, 'newpass456')
    await canvas.findByText(/passwords do not match/i)
    expect(save).toBeEnabled()
    expect(recoveredPassword).not.toHaveBeenCalled()

    // The error is on the confirmation; the new password is the one to correct.
    const next = canvas.getByLabelText('New password')
    await userEvent.clear(next)
    await userEvent.type(next, 'newpass456')
    await userEvent.click(save)
    await waitFor(() =>
      expect(recoveredPassword).toHaveBeenCalledWith({
        data: { currentPassword: 'oldpass123', newPassword: 'newpass456' },
      }),
    )
  },
}

const changePassword = fn(resolveSubmission)
export const Success: Story = {
  args: {
    changePassword: mockAction(changePassword),
  },
  play: async ({ canvasElement }) => {
    changePassword.mockClear()
    const canvas = within(canvasElement)
    await updatePassword(canvas, 'newpass123')
    await waitFor(() => {
      expect(changePassword).toHaveBeenCalledWith({
        data: { currentPassword: 'oldpass123', newPassword: 'newpass123' },
      })
    })
    // onSuccess the component resets the form → password fields clear.
    await waitFor(() => {
      expect(canvas.getByLabelText(/^current password$/i)).toHaveValue('')
      expect(canvas.getByLabelText(/^new password$/i)).toHaveValue('')
    })
  },
}

// Reset clears what was typed, and there is no Cancel link to another page.
export const ResetClearsTheFields: Story = {
  args: { changePassword: resolvingAction },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(canvas.queryByRole('link', { name: 'Cancel' })).not.toBeInTheDocument()
    expect(canvas.queryByRole('button', { name: 'Reset' })).not.toBeInTheDocument()
    const current = canvas.getByLabelText('Current password')
    await userEvent.type(current, 'old-password')
    await userEvent.click(await canvas.findByRole('button', { name: 'Reset' }))
    expect(current).toHaveValue('')
    // The primary is in the card's footer, after Reset.
    const save = canvas.getByRole('button', { name: /update password/i })
    await waitFor(() => expect(save).toBeDisabled())
    expect(save.closest('[data-slot="card-footer"]')).not.toBeNull()
  },
}
