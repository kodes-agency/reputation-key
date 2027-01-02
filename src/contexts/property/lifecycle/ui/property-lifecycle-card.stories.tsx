import type { Meta, StoryObj } from '@storybook/react'
import { useState } from 'react'
import { AuthedRouterDecorator } from '../../../../../.storybook/AuthedRouterDecorator'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import type { Action } from '#/components/hooks/use-action'
import { useActionMutation } from '#/components/hooks/use-action-mutation'
import { PropertyLifecycleCard } from './property-lifecycle-card'

const idleAction = <TInput,>(): Action<TInput> =>
  Object.assign(async (_input: TInput): Promise<unknown> => undefined, {
    isPending: false,
    error: null,
    isSuccess: false,
    data: null,
  })

const archiveAction = () => idleAction<{ data: { propertyId: string; reason: string } }>()
const lifecycleAction = () => idleAction<{ data: { propertyId: string } }>()

const baseArgs = {
  responsibilityNeeded: false,
  actions: {
    archive: archiveAction(),
    remove: archiveAction(),
    restore: lifecycleAction(),
    disconnect: lifecycleAction(),
  },
  permissions: { archive: true, restore: true, disconnect: true },
} as const

const meta: Meta<typeof PropertyLifecycleCard> = {
  title: 'Property/PropertyLifecycleCard',
  component: PropertyLifecycleCard,
  tags: ['autodocs'],
  decorators: [
    AuthedRouterDecorator,
    (Story) => (
      <div className="mx-auto max-w-4xl bg-background p-6 text-foreground">
        <Story />
      </div>
    ),
  ],
}
export default meta
type Story = StoryObj<typeof PropertyLifecycleCard>

export const Active: Story = {
  args: {
    ...baseArgs,
    property: {
      id: 'property-1',
      name: 'Harborline Suites',
      lifecycleState: 'active',
      lifecycleReason: null,
      purgeScheduledFor: null,
      googleBindingState: 'active',
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(canvas.getByText('Active')).toBeVisible()
    expect(
      canvas.getByRole('heading', {
        name: 'Closed for up to 30 days? Archive. Sold or closed for good? Remove.',
      }),
    ).toBeVisible()
    expect(canvas.getByText('Archive for up to 30 days')).toBeVisible()
    for (const sentence of [
      /Either way, you can restore it yourself for 30 days, from All properties under Removed/,
      /Customer pages, publishing and new Google work stop\./,
      /disconnect its Google profile\. You can restore it yourself for 30 days\./,
      /from when RepKey last got them from Google\. Archiving does not extend this\./,
    ]) {
      expect(canvas.getByText(sentence)).toBeVisible()
    }
    expect(canvas.queryByText('Restore within 30 days')).toBeNull()
    expect(canvas.queryByText(/season|guest pages/i)).toBeNull()
    expect(canvas.getByRole('button', { name: 'Remove property' })).toBeEnabled()
    expect(canvas.queryByRole('button', { name: /disconnect this property/i })).toBeNull()
    const archiveButton = canvas.getByRole('button', { name: 'Archive property' })
    expect(archiveButton).toBeVisible()
    expect(canvas.queryByText(/delete property/i)).not.toBeInTheDocument()
    await userEvent.click(archiveButton)
    const dialog = within(canvasElement.ownerDocument.body)
    // The alert dialog mounts through Radix's entry animation, which starts at
    // opacity 0 — sampling the first frame reads as "not visible".
    const heading = await dialog.findByRole('heading', {
      name: /archive Harborline Suites/i,
    })
    await waitFor(() => expect(heading).toBeVisible())
    const confirm = dialog.getByRole('button', { name: 'Archive property' })
    expect(confirm).toBeDisabled()
    expect(
      within(dialog.getByRole('alertdialog')).getByText(/^Customer pages, publishing/),
    ).toBeInTheDocument()
    expect(
      dialog.getByPlaceholderText('For example: Closed for renovation'),
    ).toBeInTheDocument()
    await userEvent.type(
      dialog.getByLabelText('Archive note'),
      'Temporarily closed for refurbishment',
    )
    expect(confirm).toBeEnabled()
  },
}

export const ArchivedAndGoogleConnected: Story = {
  args: {
    ...baseArgs,
    property: {
      id: 'property-1',
      name: 'Harborline Suites',
      lifecycleState: 'archived',
      lifecycleReason: 'Temporarily closed for refurbishment',
      purgeScheduledFor: new Date('2099-09-27T12:00:00.000Z'),
      googleBindingState: 'active',
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(canvas.getByText('Archived')).toBeVisible()
    expect(canvas.getByRole('button', { name: 'Restore property' })).toBeEnabled()
    expect(
      canvas.getByRole('button', {
        name: 'Disconnect this property from Google',
      }),
    ).toBeVisible()
    expect(canvas.getByText(/Sep 27, 2099/i)).toBeVisible()
  },
}

export const ArchivedNeedsResponsibleManager: Story = {
  args: {
    ...baseArgs,
    responsibilityNeeded: true,
    property: {
      id: 'property-1',
      name: 'Harborline Suites',
      lifecycleState: 'archived',
      lifecycleReason: 'Temporarily closed',
      purgeScheduledFor: new Date('2099-09-27T12:00:00.000Z'),
      googleBindingState: 'disconnected',
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(canvas.getByRole('button', { name: 'Restore property' })).toBeDisabled()
    expect(canvas.getByText(/Choose who gets review alerts first/i)).toBeVisible()
    expect(canvas.getByText('Disconnected')).toBeVisible()
  },
}

const archived = {
  id: 'property-1',
  name: 'Harborline Suites',
  lifecycleState: 'archived' as const,
  lifecycleReason: 'Seasonal closure',
  googleBindingState: 'disconnected' as const,
  purgeScheduledFor: new Date('2099-09-27T12:00:00.000Z'),
}
const save = fn()
function RecoveryScene({ failFirstSave = false }: { failFirstSave?: boolean }) {
  const [chosen, setChosen] = useState(false)
  const [connection, setConnection] = useState(failFirstSave ? 'offline' : 'ready')
  const update = useActionMutation(
    async ({ ids, revision }: { ids: readonly string[]; revision: number }) => {
      save(ids, revision)
      if (connection === 'offline') throw new Error('Offline')
      setChosen(true)
    },
    { onError: () => setConnection('readFailed') },
  )
  const state = {
    revision: chosen ? 8 : 7,
    assignments: chosen ? [{ userId: 'ada' }] : [{ userId: 'former' }],
    eligibleManagers: [{ userId: 'ada' }],
    responsibilityNeeded: false,
  }
  const members = [
    { userId: 'former', name: 'Former Manager', email: 'former@example.test' },
    { userId: 'ada', name: 'Ada Lee', email: 'ada@example.test' },
  ]
  return (
    <PropertyLifecycleCard
      {...baseArgs}
      property={archived}
      responsibilityNeeded={!chosen}
      recipientFailure={
        connection === 'readFailed'
          ? { retrying: false, onRetry: () => setConnection('ready') }
          : undefined
      }
      recoveryAlerts={{
        state,
        members,
        isPending: update.isPending,
        error: update.error,
        onSave: (ids, revision) => update({ ids, revision }),
      }}
    />
  )
}
export const ChooseReviewAlertsBeforeRestore: Story = {
  render: () => <RecoveryScene />,
  play: async ({ canvasElement }) => {
    save.mockClear()
    const page = within(canvasElement)
    const body = within(canvasElement.ownerDocument.body)
    const restore = page.getByRole('button', { name: 'Restore property' })
    expect(page.getByRole('link', { name: 'Back to Removed' })).toHaveAttribute(
      'href',
      '/properties?tab=removed',
    )
    expect(restore).toBeDisabled()
    expect(page.getByText('Nobody yet')).toBeVisible()
    await userEvent.click(page.getByRole('button', { name: 'Who gets review alerts?' }))
    const picker = within(await body.findByRole('dialog'))
    expect(picker.queryByText('Former Manager')).toBeNull()
    const submit = picker.getByRole('button', { name: 'Save review alerts' })
    expect(submit).toBeDisabled()
    await userEvent.click(picker.getByRole('checkbox', { name: /Ada Lee/ }))
    await userEvent.click(submit)
    await waitFor(() => expect(save).toHaveBeenCalledWith(['ada'], 7))
    await waitFor(() => expect(restore).toBeEnabled())
    await userEvent.click(restore)
    const confirm = within(await body.findByRole('alertdialog'))
    expect(confirm.getByText(/reconnect Google/i)).toBeInTheDocument()
  },
}
export const RecoveryEnded: Story = {
  args: {
    ...baseArgs,
    property: { ...archived, purgeScheduledFor: new Date('2001-01-01T00:00:00Z') },
  },
  play: async ({ canvasElement }) => {
    const page = within(canvasElement)
    expect(page.queryByRole('button', { name: 'Restore property' })).toBeNull()
    expect(page.getByText(/contact support to restore/i)).toBeVisible()
  },
}

export const FailedSaveAndRefreshKeepTheRecipient: Story = {
  render: () => <RecoveryScene failFirstSave />,
  play: async ({ canvasElement }) => {
    save.mockClear()
    const page = within(canvasElement)
    const body = within(canvasElement.ownerDocument.body)
    await userEvent.click(page.getByRole('button', { name: 'Who gets review alerts?' }))
    const picker = within(await body.findByRole('dialog'))
    const choice = picker.getByRole('checkbox', { name: /Ada Lee/ })
    const submit = picker.getByRole('button', { name: 'Save review alerts' })
    await userEvent.click(choice)
    await userEvent.click(submit)
    await expect(
      await picker.findByText('Something went wrong. Try again.'),
    ).toBeVisible()
    await expect(
      picker.getByText('Review alert recipients could not be loaded.'),
    ).toBeVisible()
    await expect(choice).toBeChecked()
    await expect(choice).toBeDisabled()
    await expect(submit).toBeDisabled()
    await userEvent.click(picker.getByRole('button', { name: 'Try again' }))
    await expect(choice).toBeChecked()
    await expect(choice).toBeEnabled()
    await expect(submit).toBeEnabled()
    await userEvent.click(submit)
    await waitFor(() => expect(body.queryByRole('dialog')).toBeNull())
    expect(save).toHaveBeenLastCalledWith(['ada'], 7)
    expect(page.getByRole('button', { name: 'Restore property' })).toBeEnabled()
  },
}

export const RestoreWaitsForCurrentRecipients: Story = {
  args: {
    ...baseArgs,
    property: archived,
    recipientFailure: { retrying: false, onRetry: fn() },
  },
  play: async ({ canvasElement, args }) => {
    const page = within(canvasElement)
    expect(page.getByRole('button', { name: 'Restore property' })).toBeDisabled()
    expect(page.queryByText('Choose who gets review alerts first')).toBeNull()
    expect(page.queryByRole('button', { name: 'Who gets review alerts?' })).toBeNull()
    await userEvent.click(page.getByRole('button', { name: 'Try again' }))
    expect(args.recipientFailure?.onRetry).toHaveBeenCalledOnce()
  },
}
