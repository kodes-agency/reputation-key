// What the Google accounts page shows when an account was disconnected: the fold
// of disconnected accounts stays closed unless it holds something to act on.
import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { AuthedRouterDecorator } from '../../../../../.storybook/AuthedRouterDecorator'
import type { Action } from '#/components/hooks/use-action'
import { Button } from '#/components/ui/button'
import { openAlertDialog } from '#/components/ui/confirmation-dialog.stories.open'
import type { GoogleConnectionDto } from '#/contexts/integration/public-api'
import type { ConnectionUsage } from '../contracts'
import { IntegrationsSettingsPage } from './integrations-settings-page'

const account = (
  name: string,
  status: GoogleConnectionDto['status'] = 'active',
): GoogleConnectionDto => ({
  id: name,
  organizationId: 'organization-1',
  accountEmail: `${name}@harborline.test`,
  scopes: [],
  connectedBy: 'user-1',
  status,
  createdAt: new Date('2026-08-27T00:00:00Z'),
  updatedAt: new Date('2026-08-27T00:00:00Z'),
})

const usageOf = (name: string, count: number): readonly ConnectionUsage[] =>
  Array.from({ length: count }, (_, index) => ({
    account: name,
    propertyId: `10000000-0000-4000-8000-00000000030${index}`,
    name: `Harborline ${index + 1}`,
    state: 'active',
  }))

const settled = { isPending: false, error: null, isSuccess: false, data: null }

type HarnessProps = Readonly<{
  initial: readonly GoogleConnectionDto[]
  /** What the read of the linked properties answers, once it is read. */
  usage?: readonly ConnectionUsage[]
  /** The list is drawn again only after the dialog was told the disconnect is done. */
  isListLate?: boolean
}>

/** The page with a list that changes as it does in the app: after the disconnect. */
function SettingsHarness({ initial, usage, isListLate = false }: HarnessProps) {
  const [connections, setConnections] = useState(initial)
  const [readUsage, setReadUsage] = useState<readonly ConnectionUsage[]>()
  const disconnectGoogle: Action<
    { data: { connectionId: string } },
    { connection: GoogleConnectionDto }
  > = Object.assign(async ({ data }: { data: { connectionId: string } }) => {
    const connection = account(data.connectionId, 'disconnected')
    const readAgain = () =>
      setConnections((current) =>
        current.map((row) => (row.id === connection.id ? connection : row)),
      )
    if (isListLate) setTimeout(readAgain)
    else readAgain()
    return { connection }
  }, settled)
  return (
    <>
      <IntegrationsSettingsPage
        connections={connections}
        usage={readUsage}
        connectGoogle={Object.assign(
          async () => ({ url: 'https://accounts.google.test/oauth' }),
          settled,
        )}
        disconnectGoogle={disconnectGoogle}
      />
      <Button variant="outline" onClick={() => setReadUsage([...(usage ?? [])])}>
        Read properties
      </Button>
    </>
  )
}

const meta: Meta<typeof SettingsHarness> = {
  title: 'Settings/IntegrationsSettingsPage',
  component: SettingsHarness,
  decorators: [AuthedRouterDecorator],
}
export default meta
type Story = StoryObj<typeof SettingsHarness>

const fold = (canvasElement: HTMLElement) =>
  within(canvasElement).getByRole('button', { name: /^Disconnected accounts/ })

/** Confirms the disconnect of the first account on the page. */
async function disconnect(canvasElement: HTMLElement) {
  const dialog = await openAlertDialog(canvasElement, 'Disconnect')
  await userEvent.click(dialog.getByRole('button', { name: 'Disconnect account' }))
}

/**
 * Properties that still depend on a disconnected account get no reviews. The fold
 * opens as soon as they are known, and stays closed for someone who closed it.
 */
export const DisconnectedAccountStillUsed: Story = {
  args: {
    initial: [account('north'), account('west', 'disconnected')],
    usage: usageOf('west', 5),
  },
  play: async ({ canvas, canvasElement }) => {
    await expect(fold(canvasElement)).toHaveAttribute('aria-expanded', 'false')
    const read = canvas.getByRole('button', { name: 'Read properties' })
    await userEvent.click(read)
    await expect(fold(canvasElement)).toHaveAttribute('aria-expanded', 'true')
    await expect(fold(canvasElement)).toHaveAccessibleName(
      'Disconnected accounts (1) · 5 properties',
    )
    await expect(canvas.getByText('west@harborline.test')).toBeVisible()

    await userEvent.click(fold(canvasElement))
    await userEvent.click(read)
    await expect(fold(canvasElement)).toHaveAttribute('aria-expanded', 'false')
  },
}

/** The row moves into the closed fold, so the focus goes to the fold's own line. */
export const DisconnectOneOfTwo: Story = {
  args: { initial: [account('north'), account('west', 'reauth_required')] },
  play: async ({ canvasElement }) => {
    await disconnect(canvasElement)
    await waitFor(() => expect(fold(canvasElement)).toHaveFocus())
    await expect(fold(canvasElement)).toHaveAttribute('aria-expanded', 'false')
  },
}

/** With no other account left there is nothing else to show, also after closing the fold. */
export const DisconnectTheLastOne: Story = {
  args: {
    initial: [account('north'), account('west', 'disconnected')],
    isListLate: true,
  },
  play: async ({ canvas, canvasElement }) => {
    await userEvent.click(fold(canvasElement))
    await expect(fold(canvasElement)).toHaveAttribute('aria-expanded', 'true')
    await userEvent.click(fold(canvasElement))
    await expect(fold(canvasElement)).toHaveAttribute('aria-expanded', 'false')

    await disconnect(canvasElement)
    await waitFor(() => expect(fold(canvasElement)).toHaveFocus())
    await expect(fold(canvasElement)).toHaveAttribute('aria-expanded', 'true')
    await expect(canvas.getByText('north@harborline.test')).toBeVisible()
    await expect(canvas.queryByRole('button', { name: 'Disconnect' })).toBeNull()
  },
}
