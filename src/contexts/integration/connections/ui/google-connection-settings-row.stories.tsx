// The Organization's Google connection row. Disconnecting stops syncing and
// replying and revokes access, for every Property that uses the account, so the
// button asks first (the Property-level disconnect already did). What the
// account imported stays until Google's 30-day limit.
import type { Meta, StoryObj } from '@storybook/react'
import { expect, fn, userEvent, waitFor } from 'storybook/test'
import { AuthedRouterDecorator } from '../../../../../.storybook/AuthedRouterDecorator'
import type { GoogleConnectionDto } from '#/contexts/integration/public-api'
import { openAlertDialog } from '#/components/ui/confirmation-dialog.stories.open'
import { GoogleConnectionSettingsRow } from './google-connection-settings-row'

const connection: GoogleConnectionDto = {
  id: 'connection-7',
  organizationId: 'organization-1',
  accountEmail: 'owner@harborline.test',
  scopes: [],
  connectedBy: 'user-1',
  status: 'active',
  createdAt: new Date('2026-08-27T00:00:00Z'),
  updatedAt: new Date('2026-08-27T00:00:00Z'),
}

const meta: Meta<typeof GoogleConnectionSettingsRow> = {
  title: 'Settings/GoogleConnectionSettingsRow',
  component: GoogleConnectionSettingsRow,
  tags: ['autodocs'],
  args: {
    connection,
    getAuthUrl: fn(async () => ({ url: 'https://accounts.google.test/oauth' })),
    authorizationPending: false,
    disconnectPending: false,
    onDisconnect: fn(),
  },
}
export default meta
type Story = StoryObj<typeof GoogleConnectionSettingsRow>

const openDisconnect = (canvasElement: HTMLElement) =>
  openAlertDialog(canvasElement, 'Disconnect')

/** Pressing Disconnect asks; nothing is disconnected until the dialog is confirmed. */
export const AsksBeforeDisconnecting: Story = {
  play: async ({ canvasElement, args }) => {
    const dialog = await openDisconnect(canvasElement)
    expect(args.onDisconnect).not.toHaveBeenCalled()
    expect(
      dialog.getByRole('heading', { name: 'Disconnect this Google account?' }),
    ).toBeVisible()
    await userEvent.click(dialog.getByRole('button', { name: 'Disconnect account' }))
    expect(args.onDisconnect).toHaveBeenCalledTimes(1)
    expect(args.onDisconnect).toHaveBeenCalledWith('connection-7')
  },
}

/** Keeping the connection leaves it exactly as it was. */
export const KeepConnected: Story = {
  play: async ({ canvasElement, args }) => {
    const dialog = await openDisconnect(canvasElement)
    await userEvent.click(dialog.getByRole('button', { name: 'Keep connected' }))
    await waitFor(() => expect(dialog.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(args.onDisconnect).not.toHaveBeenCalled()
  },
}

export const AsksBeforeDisconnectingLight: Story = {
  parameters: { theme: 'light' },
  play: async ({ canvasElement, args }) => {
    await openDisconnect(canvasElement)
    expect(args.onDisconnect).not.toHaveBeenCalled()
  },
}
export const OneLocationNeedsAttention: Story = {
  decorators: [AuthedRouterDecorator],
  args: {
    usage: [
      {
        account: connection.id,
        propertyId: '10000000-0000-4000-8000-000000000101',
        name: 'Harbor Inn',
        state: 'active',
      },
      {
        account: connection.id,
        propertyId: '10000000-0000-4000-8000-000000000102',
        name: 'Bay Cafe',
        state: 'account_confirmation_required',
      },
    ],
  },
  play: async ({ canvas }) => {
    expect(canvas.getByText('Connected')).toBeVisible()
    expect(canvas.getByText('2 properties on this account')).toBeVisible()
    expect(
      canvas.getByRole('link', { name: /Bay Cafe.*Confirm account/ }),
    ).toHaveAttribute(
      'href',
      '/properties/10000000-0000-4000-8000-000000000102/settings/google',
    )
    expect(canvas.getByRole('link', { name: 'Harbor Inn' })).toBeVisible()
  },
}
