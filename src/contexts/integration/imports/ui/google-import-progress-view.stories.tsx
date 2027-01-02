import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react'
import { expect, fireEvent, userEvent, waitFor, within } from 'storybook/test'
import { AuthedRouterDecorator } from '../../../../../.storybook/AuthedRouterDecorator'
import type {
  ImportProgressDto,
  ImportProgressItemDto,
} from '#/contexts/integration/public-api'
import { Button } from '#/components/ui/button'
import { SetupPropertiesStep } from '#/components/features/property-setup'
import {
  createSetupFnsFixture,
  STORY_ADMIN,
  STORY_MANAGER,
  type StorySetupProperty,
} from '#/components/features/property-setup/setup.stories.fixtures'
import { GoogleImportProgressView } from './google-import-progress-view'
import { importedPropertiesForAi } from './google-import-progress-model'
import { openImportDetailsForProperty } from './google-import.stories.play'

const MERIDIAN: StorySetupProperty = {
  propertyId: '10000000-0000-4000-8000-000000000011',
  name: 'The Meridian Grand Resort',
  countryCode: 'GB',
}

const items: readonly ImportProgressItemDto[] = [
  {
    itemId: '10000000-0000-4000-8000-000000000010',
    propertyName: 'The Meridian Grand Resort',
    action: 'create',
    status: 'imported',
    outcomeCode: 'imported',
    messageKey: 'property_import.imported',
    retryable: false,
    retryRevision: 0,
    userAction: 'none',
    propertyId: '10000000-0000-4000-8000-000000000011',
    invalidProfileField: null,
  },
  {
    itemId: '10000000-0000-4000-8000-000000000020',
    propertyName: 'Juniper Street Café',
    action: 'create',
    status: 'failed',
    outcomeCode: 'temporarily_unavailable',
    messageKey: 'property_import.temporarily_unavailable',
    retryable: true,
    retryRevision: 2,
    userAction: 'retry',
    propertyId: null,
    invalidProfileField: null,
  },
]

const processing: ImportProgressDto = {
  contractVersion: 3,
  importJobId: '10000000-0000-4000-8000-000000000001',
  requestId: '10000000-0000-4000-8000-000000000002',
  status: 'processing',
  totalCount: 4,
  processedCount: 2,
  counts: {
    pending: 2,
    processing: 0,
    imported: 1,
    relinked: 0,
    already_exists: 0,
    failed: 1,
    cancelled: 0,
  },
  items,
  canRetry: true,
  pollAfterMs: 2_000,
  purgeAt: null,
  updatedAt: '2026-08-12T10:00:00.000Z',
}

/** Settled with one failed row, which stands above the setup step; the rest fold below it. */
const completedWithIssues: ImportProgressDto = {
  ...processing,
  status: 'completed_with_issues',
  processedCount: 4,
  pollAfterMs: null,
  counts: { ...processing.counts, pending: 0, imported: 3 },
}

function ProgressHarness({
  snapshot = processing,
  property = MERIDIAN,
}: {
  snapshot?: ImportProgressDto
  property?: StorySetupProperty
}) {
  const [retried, setRetried] = useState(false)
  const [fns] = useState(() => createSetupFnsFixture({ properties: [property] }))
  return (
    <>
      <GoogleImportProgressView
        progress={snapshot}
        setupStep={(onAskingChange) => (
          <SetupPropertiesStep
            properties={importedPropertiesForAi(snapshot)}
            fns={fns}
            viewerUserId={STORY_ADMIN.userId}
            onAskingChange={onAskingChange}
          />
        )}
        isPollingError={false}
        isRefreshing={false}
        isCancelling={false}
        retryingItemId={null}
        onRefresh={() => {}}
        onRetry={() => setRetried(true)}
        onCancel={() => {}}
      />
      {retried ? <p role="status">Retry requested</p> : null}
    </>
  )
}

/** A finished import reports itself in words: nothing left to watch or refresh. */
async function expectSettled(canvasElement: HTMLElement) {
  const canvas = within(canvasElement)
  // Named: the setup questions draw a progress bar of their own.
  await expect(
    canvas.queryByRole('progressbar', { name: /google property import/i }),
  ).toBeNull()
  await expect(canvas.queryByRole('button', { name: /refresh/i })).toBeNull()
}

const meta: Meta<typeof GoogleImportProgressView> = {
  title: 'Integration/GoogleImport/ProgressView',
  component: GoogleImportProgressView,
  parameters: { layout: 'padded' },
  decorators: [AuthedRouterDecorator],
  args: { setupStep: () => null },
}
export default meta
type Story = StoryObj<typeof GoogleImportProgressView>

/** A freshly committed import: nothing processed, but visibly alive. */
export const Queued: Story = {
  render: () => (
    <ProgressHarness
      snapshot={{
        ...processing,
        status: 'queued',
        processedCount: 0,
        counts: { ...processing.counts, pending: 4, imported: 0, failed: 0 },
        items: processing.items.map((item) => ({
          ...item,
          status: 'pending' as const,
          outcomeCode: null,
          messageKey: 'property_import.pending' as const,
          retryable: false,
          userAction: 'none' as const,
          propertyId: null,
        })),
      }}
    />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const bar = canvas.getByRole('progressbar')
    await expect(bar).not.toHaveAttribute('aria-valuenow')
    await expect(bar).toHaveAttribute('aria-valuetext', expect.stringMatching(/queued/i))
    await expect(canvas.getByText(/import worker picks this up/i)).toBeVisible()
    await expect(canvas.queryByText(/0% complete/)).not.toBeInTheDocument()
  },
}

/**
 * The import settled with a property: the wizard's last step opens under the
 * summary and the one row that needs attention. The imported row folds away.
 */
export const ImportedThenSetUp: Story = {
  render: () => <ProgressHarness snapshot={completedWithIssues} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(
      canvas.findByRole('heading', { name: 'Set up properties' }),
    ).resolves.toBeVisible()
    await expect(
      canvas.findByRole('textbox', { name: 'Public display name' }),
    ).resolves.toHaveValue('The Meridian Grand Resort')
    await expect(
      canvas.queryByRole('link', { name: /view property the meridian grand resort/i }),
    ).toBeNull()
    await expectSettled(canvasElement)
    await expect(canvas.getByText('3 properties ready · 1 needs attention')).toBeVisible()
    // The question's Next is the one filled button while setup is open.
    for (const name of ['View properties', 'Start another import']) {
      await expect(canvas.getByRole('link', { name })).toHaveAttribute(
        'data-variant',
        'outline',
      )
    }
    await expect(canvasElement.scrollWidth).toBeLessThanOrEqual(canvasElement.clientWidth)
  },
}

export const ResumedWithMixedOutcomes: Story = {
  render: () => (
    <ProgressHarness
      snapshot={{
        ...completedWithIssues,
        totalCount: 3,
        processedCount: 3,
        counts: { ...completedWithIssues.counts, imported: 1, failed: 2 },
        items: [
          ...items,
          {
            ...items[1]!,
            itemId: '10000000-0000-4000-8000-000000000030',
            propertyName: 'Birch Inn',
            outcomeCode: 'reconnect_required',
            messageKey: 'property_import.reconnect_required',
            retryable: false,
            userAction: 'reconnect',
          },
        ],
      }}
    />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const links = canvas.getAllByRole('link', {
      name: /check google connection for birch inn/i,
    })
    await expect(
      canvas.getByRole('link', { name: /import birch inn again/i }),
    ).toHaveAttribute('href', '/properties/import-google')
    await expect(
      canvas
        .getAllByText(/if needed, then import again/i)
        .some((row) => row.checkVisibility()),
    ).toBe(true)
    await expect(links.find((link) => link.checkVisibility())).toHaveAttribute(
      'href',
      '/settings/integrations',
    )
    await expect(
      canvas.getByRole('button', { name: /^try (this property )?again$/i }),
    ).toBeVisible()
    await openImportDetailsForProperty(
      canvasElement,
      /view property the meridian grand resort/i,
    )
    await expectSettled(canvasElement)
  },
}

/** The person stopped the import: nothing went wrong, so the heading does not warn. */
export const StoppedByThePerson: Story = {
  render: () => (
    <ProgressHarness
      snapshot={{
        ...completedWithIssues,
        totalCount: 2,
        processedCount: 2,
        canRetry: false,
        counts: { ...completedWithIssues.counts, imported: 1, failed: 0, cancelled: 1 },
        items: [
          items[0]!,
          {
            ...items[1]!,
            status: 'cancelled',
            outcomeCode: 'user_cancelled',
            messageKey: 'property_import.user_cancelled',
            retryable: false,
            userAction: 'none',
          },
        ],
      }}
    />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByRole('heading', { name: 'Import stopped' })).toBeVisible()
    await expect(canvas.getByText('Stopped')).toBeVisible()
    await expect(canvas.getByText('1 property ready · 1 canceled')).toBeVisible()
    await expectSettled(canvasElement)
  },
}

/** The rows that are fine fold away behind "Import details". */
export const ImportDetailsFolded: Story = {
  render: () => (
    <ProgressHarness
      snapshot={{
        ...processing,
        status: 'completed',
        processedCount: 1,
        totalCount: 1,
        pollAfterMs: null,
        counts: { ...processing.counts, pending: 0, imported: 1, failed: 0 },
        items: [processing.items[0]!],
      }}
    />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(
      canvas.queryByRole('link', { name: /view property the meridian grand resort/i }),
    ).toBeNull()
    await openImportDetailsForProperty(
      canvasElement,
      /view property the meridian grand resort/i,
    )
    await expectSettled(canvasElement)
  },
}

/** A relinked property that is already configured is not asked again. */
export const RelinkedPropertyAlreadySetUp: Story = {
  render: () => (
    <ProgressHarness
      property={{
        ...MERIDIAN,
        publicDisplayNameConfirmed: true,
        defaultReplyLanguage: 'en-Latn',
        aiEnabled: true,
        managerIds: [STORY_MANAGER.userId],
      }}
      snapshot={{
        ...processing,
        status: 'completed',
        processedCount: 1,
        totalCount: 1,
        pollAfterMs: null,
        counts: { ...processing.counts, pending: 0, imported: 0, relinked: 1, failed: 0 },
        items: [
          {
            ...processing.items[0]!,
            action: 'relink',
            status: 'relinked',
            outcomeCode: 'relinked',
            messageKey: 'property_import.relinked',
          },
        ],
      }}
    />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.findByText('Nothing left to ask')).resolves.toBeVisible()
    await expect(canvas.queryByRole('radio')).toBeNull()
    // No question is open, so going on to the properties is the main step.
    await expect(canvas.getByRole('link', { name: 'View properties' })).toHaveAttribute(
      'data-variant',
      'default',
    )
    await expectSettled(canvasElement)
  },
}

export const Processing: Story = {
  render: () => <ProgressHarness />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '50')
    // The browser has the viewer's clock, so the caption carries the time.
    await expect(canvas.getByText(/50% complete · Last updated/)).toBeVisible()
    const retries = canvas.getAllByRole('button', { name: /try (this property )?again/i })
    await userEvent.click(retries[0]!)
    await expect(canvas.getByRole('status')).toHaveTextContent(/retry requested/i)
    await expect(canvasElement.scrollWidth).toBeLessThanOrEqual(canvasElement.clientWidth)
  },
}

export const CompletedWithIssues: Story = {
  render: () => <ProgressHarness snapshot={completedWithIssues} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByRole('link', { name: /view properties/i })).toBeVisible()
    await expectSettled(canvasElement)
    // What needs attention comes before the setup questions.
    const failed = canvas
      .getAllByText('Juniper Street Café')
      .find((row) => row.checkVisibility())!
    const setup = await canvas.findByRole('heading', { name: 'Set up properties' })
    await expect(
      failed.compareDocumentPosition(setup) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    // The rows that are fine do not stand between the two.
    const details = canvas.getByRole('button', { name: /import details/i })
    await expect(
      setup.compareDocumentPosition(details) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  },
}

const completed: ImportProgressDto = {
  ...processing,
  status: 'completed',
  processedCount: 4,
  pollAfterMs: null,
  canRetry: false,
  items: [],
  counts: { ...processing.counts, pending: 0, imported: 4, failed: 0 },
}

/** The button stands for the next status read, which the page makes by itself. */
function EndingHarness() {
  const [snapshot, setSnapshot] = useState(processing)
  return (
    <>
      <ProgressHarness snapshot={snapshot} />
      <Button onClick={() => setSnapshot(completed)}>Read the status</Button>
    </>
  )
}

/**
 * The import ends while someone waits on it: the end is said once, politely, and
 * the focus that was on a button of the running import goes to the heading.
 */
export const EndsWhileWaiting: Story = {
  render: () => <EndingHarness />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const news = canvasElement.querySelector('p.sr-only[aria-live="polite"]')
    await expect(news).toBeEmptyDOMElement()
    canvas.getByRole('button', { name: 'Refresh status' }).focus()
    // Not a user's press: that would take the focus with it.
    await fireEvent.click(canvas.getByRole('button', { name: 'Read the status' }))
    const heading = await canvas.findByRole('heading', { name: 'Import complete' })
    await expect(news).toHaveTextContent('Import complete. 4 properties ready')
    await waitFor(() => expect(heading).toHaveFocus())
  },
}

/** Someone who is elsewhere on the page when the import ends is left there. */
export const EndsWithoutTakingFocus: Story = {
  render: () => <EndingHarness />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const elsewhere = canvas.getByRole('button', { name: 'Read the status' })
    await userEvent.click(elsewhere)
    await expect(
      canvas.findByRole('heading', { name: 'Import complete' }),
    ).resolves.toBeVisible()
    await expect(elsewhere).toHaveFocus()
  },
}

/**
 * Every selected location was already bound. Nothing failed, so the server calls
 * the import complete, and one sentence says why nothing new appeared.
 */
export const AllAlreadyLinked: Story = {
  render: () => (
    <ProgressHarness
      snapshot={{
        ...processing,
        status: 'completed',
        totalCount: 3,
        processedCount: 3,
        pollAfterMs: null,
        canRetry: false,
        items: [],
        counts: {
          pending: 0,
          processing: 0,
          imported: 0,
          relinked: 0,
          already_exists: 3,
          failed: 0,
          cancelled: 0,
        },
      }}
    />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByRole('heading', { name: 'Import complete' })).toBeVisible()
    await expect(canvas.queryByText('Complete with issues')).toBeNull()
    await expect(canvas.getByText('3 properties were already here')).toBeVisible()
    await expectSettled(canvasElement)
    await expect(canvasElement.scrollWidth).toBeLessThanOrEqual(canvasElement.clientWidth)
  },
}

/**
 * The Property context rejected a confirmed detail. The row names the field and
 * sends the manager back to import the location again; a retry could not help.
 */
export const RejectedProfile: Story = {
  render: () => (
    <ProgressHarness
      snapshot={{
        ...processing,
        status: 'failed',
        totalCount: 1,
        processedCount: 1,
        pollAfterMs: null,
        canRetry: false,
        counts: { ...processing.counts, pending: 0, imported: 0, failed: 1 },
        items: [
          {
            ...items[1]!,
            outcomeCode: 'tenant_profile_invalid',
            messageKey: 'property_import.tenant_profile_invalid',
            retryable: false,
            userAction: 'none',
            invalidProfileField: 'timezone',
          },
        ],
      }}
    />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const messages = canvas.getAllByText(
      'The timezone was rejected. Choose a valid timezone and import this location again.',
    )
    await expect(messages.some((message) => message.checkVisibility())).toBe(true)
    const links = canvas.getAllByRole('link', {
      name: /import juniper street café again/i,
    })
    await expect(links[0]).toHaveAttribute('href', '/properties/import-google')
    await expect(
      canvas.queryByRole('button', { name: /try (this property )?again/i }),
    ).toBeNull()
    await expect(canvas.getByText('No properties were imported.')).toBeVisible()
    await expectSettled(canvasElement)
  },
}

/**
 * A location that was already bound links to the Property that holds it. It is
 * not this import's Property, so the import has nothing to set up.
 */
export const AlreadyLinkedProperty: Story = {
  render: () => (
    <ProgressHarness
      snapshot={{
        ...processing,
        status: 'completed',
        totalCount: 1,
        processedCount: 1,
        pollAfterMs: null,
        canRetry: false,
        counts: {
          ...processing.counts,
          pending: 0,
          imported: 0,
          failed: 0,
          already_exists: 1,
        },
        items: [
          {
            ...items[0]!,
            status: 'already_exists',
            outcomeCode: 'already_exists',
            messageKey: 'property_import.already_exists',
            propertyId: '10000000-0000-4000-8000-000000000031',
          },
        ],
      }}
    />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const links = canvas.getAllByRole('link', {
      name: /view the existing property for the meridian grand resort/i,
    })
    await expect(links[0]).toHaveAttribute(
      'href',
      '/properties/10000000-0000-4000-8000-000000000031',
    )
    await expect(canvas.queryByRole('heading', { name: 'Set up properties' })).toBeNull()
    await expect(canvas.getByRole('heading', { name: 'Import complete' })).toBeVisible()
    await expect(canvas.getByText('1 property was already here')).toBeVisible()
    await expectSettled(canvasElement)
  },
}

export const LiveUpdatesPaused: Story = {
  args: {
    progress: processing,
    isPollingError: true,
    isRefreshing: false,
    isCancelling: false,
    retryingItemId: null,
    onRefresh: () => {},
    onRetry: () => {},
    onCancel: () => {},
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByRole('alert')).toHaveTextContent('Live updates paused')
  },
}

export const RetryInFlight: Story = {
  args: {
    progress: processing,
    isPollingError: false,
    isRefreshing: false,
    isCancelling: false,
    retryingItemId: items[1]!.itemId,
    onRefresh: () => {},
    onRetry: () => {},
    onCancel: () => {},
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const retryButtons = canvas.getAllByRole('button', { name: /trying again/i })
    await Promise.all(retryButtons.map((button) => expect(button).toBeDisabled()))
    await expect(canvasElement.scrollWidth).toBeLessThanOrEqual(canvasElement.clientWidth)
  },
}

export const RefreshInFlight: Story = {
  args: {
    progress: processing,
    isPollingError: false,
    isRefreshing: true,
    isCancelling: false,
    retryingItemId: null,
    onRefresh: () => {},
    onRetry: () => {},
    onCancel: () => {},
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByRole('button', { name: /refreshing/i })).toBeDisabled()
  },
}
