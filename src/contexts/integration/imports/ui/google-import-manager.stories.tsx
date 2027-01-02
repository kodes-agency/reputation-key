import { useEffect } from 'react'
import type { Meta, StoryObj } from '@storybook/react'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import { AuthedRouterDecorator } from '../../../../../.storybook/AuthedRouterDecorator'
import {
  createSetupFnsFixture,
  STORY_ADMIN,
} from '#/components/features/property-setup/setup.stories.fixtures'
import type {
  GoogleConnectionDto,
  ImportProgressDto,
} from '#/contexts/integration/public-api'
import { GoogleImportManager } from './google-import-manager'
import { openImportDetailsForProperty } from './google-import.stories.play'
import type {
  GoogleImportFns,
  GoogleImportManagerProps,
} from './google-import-manager-contract'

const ORGANIZATION_ID = 'org-story'
const IMPORTED_PROPERTY_ID = '10000000-0000-4000-8000-000000000011'
const IMPORT_JOB_ID = '10000000-0000-4000-8000-000000000001'

const connection: GoogleConnectionDto = {
  id: '10000000-0000-4000-8000-000000000003',
  organizationId: ORGANIZATION_ID,
  accountEmail: 'reviews@meridian-hotels.example',
  scopes: ['https://www.googleapis.com/auth/business.manage'],
  connectedBy: 'user-story',
  status: 'active',
  createdAt: new Date('2026-08-12T10:00:00.000Z'),
  updatedAt: new Date('2026-08-12T10:00:00.000Z'),
}

const completed: ImportProgressDto = {
  contractVersion: 3,
  importJobId: IMPORT_JOB_ID,
  requestId: '10000000-0000-4000-8000-000000000002',
  status: 'completed',
  totalCount: 1,
  processedCount: 1,
  counts: {
    pending: 0,
    processing: 0,
    imported: 1,
    relinked: 0,
    already_exists: 0,
    failed: 0,
    cancelled: 0,
  },
  items: [
    {
      itemId: '10000000-0000-4000-8000-000000000010',
      propertyName: 'Studio Priority',
      action: 'create',
      status: 'imported',
      outcomeCode: 'imported',
      messageKey: 'property_import.imported',
      retryable: false,
      retryRevision: 0,
      userAction: 'none',
      propertyId: IMPORTED_PROPERTY_ID,
      invalidProfileField: null,
    },
  ],
  canRetry: false,
  pollAfterMs: null,
  purgeAt: '2026-09-11T10:00:00.000Z',
  updatedAt: '2026-08-12T10:00:00.000Z',
}

// Discovery must stay idle on the progress route: every discovery fn throws so
// a stray call fails the story instead of silently rendering an empty panel.
const neverCalled = (name: string) =>
  fn(async () => {
    throw new Error(`${name} must not be called on the progress route`)
  })
const importFns = {
  getGoogleAuthUrl: neverCalled('getGoogleAuthUrl'),
  listImportAccounts: neverCalled('listImportAccounts'),
  listImportCandidates: neverCalled('listImportCandidates'),
  renewImportAuthorizationLease: neverCalled('renewImportAuthorizationLease'),
  startPropertyImportV2: neverCalled('startPropertyImportV2'),
  recoverPropertyImportV2: neverCalled('recoverPropertyImportV2'),
  getPropertyImportV2Status: fn(async () => completed),
  retryPropertyImportItem: neverCalled('retryPropertyImportItem'),
  cancelPropertyImportV2: neverCalled('cancelPropertyImportV2'),
} as unknown as GoogleImportFns

const meta = {
  title: 'Integration/GoogleImport/Manager',
  component: GoogleImportManager,
  parameters: { layout: 'padded' },
  decorators: [AuthedRouterDecorator],
  args: {
    organizationId: ORGANIZATION_ID,
    connections: [connection],
    importFns,
    setupFns: createSetupFnsFixture({
      properties: [
        { propertyId: IMPORTED_PROPERTY_ID, name: 'Studio Priority', countryCode: 'FR' },
      ],
    }),
    viewerUserId: STORY_ADMIN.userId,
  },
} satisfies Meta<typeof GoogleImportManager>

export default meta
type Story = StoryObj<typeof meta>

/** The wizard step the frame marks as current. */
function currentStep(canvasElement: HTMLElement): HTMLElement | undefined {
  const steps = within(canvasElement).getByRole('list', { name: /import steps/i })
  return within(steps)
    .getAllByRole('listitem')
    .find((step) => step.getAttribute('aria-current') === 'step')
}

/**
 * The `$importId` route mounts the manager with the import already loaded.
 * Under StrictMode the discovery hook's cleanup used to clear the step back to
 * discovery, so the page the user had just been sent to showed "Google location
 * details expired" instead of their import.
 */
export const ProgressRoute: Story = {
  args: { initialProgress: completed },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(
      canvas.findByRole('heading', { name: /import complete/i }),
    ).resolves.toBeVisible()
    await expect(
      canvas.queryByRole('progressbar', { name: /google property import/i }),
    ).toBeNull()
    await expect(canvas.getByText('1 property ready')).toBeVisible()
    await expect(
      canvas.queryByText(/google location details expired/i),
    ).not.toBeInTheDocument()
    await expect(currentStep(canvasElement)).toHaveTextContent(/set up properties/i)
    await expect(
      canvas.findByRole('textbox', { name: 'Public display name' }, { timeout: 5_000 }),
    ).resolves.toHaveValue('Studio Priority')
    // The finished import folds away; its rows are one click from the setup.
    await openImportDetailsForProperty(canvasElement, /view property studio priority/i)
  },
}

const SECOND_PROPERTY_ID = '10000000-0000-4000-8000-000000000012'

/** A Property the setup has nothing to ask about, so what follows it shows at once. */
const configured = (propertyId: string, name: string) => ({
  propertyId,
  name,
  countryCode: 'FR',
  publicDisplayNameConfirmed: true,
  defaultReplyLanguage: 'fr-Latn',
  aiEnabled: true,
  managerIds: [STORY_ADMIN.userId],
})

type GoalStep = NonNullable<GoogleImportManagerProps['ratingGoalStep']>

/** Stands for the rating goal step, which has a question open: the route draws the real one. */
function GoalStepStandIn({
  propertyId,
  onAskingChange,
}: Readonly<{ propertyId: string; onAskingChange: Parameters<GoalStep>[1] }>) {
  useEffect(() => onAskingChange(true), [onAskingChange])
  return <p>Rating goal step for {propertyId}</p>
}

const ratingGoalStep: GoalStep = (propertyId, onAskingChange) => (
  <GoalStepStandIn propertyId={propertyId} onAskingChange={onAskingChange} />
)

/** The way on to the properties is filled only while the setup asks nothing. */
const expectViewProperties = (canvasElement: HTMLElement, variant: string) =>
  waitFor(() =>
    expect(
      within(canvasElement).getByRole('link', { name: 'View properties' }),
    ).toHaveAttribute('data-variant', variant),
  )

const twoImported: ImportProgressDto = {
  ...completed,
  totalCount: 2,
  processedCount: 2,
  counts: { ...completed.counts, imported: 2 },
  items: [
    ...completed.items,
    {
      ...completed.items[0]!,
      itemId: '10000000-0000-4000-8000-000000000013',
      propertyName: 'Studio Seconde',
      propertyId: SECOND_PROPERTY_ID,
    },
  ],
}

/** A single-Property import ends on that Property's Google rating goal (decision 13). */
export const SingleImportOffersTheRatingGoal: Story = {
  args: {
    initialProgress: completed,
    setupFns: createSetupFnsFixture({
      properties: [configured(IMPORTED_PROPERTY_ID, 'Studio Priority')],
    }),
    ratingGoalStep: fn(ratingGoalStep),
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    await expect(
      canvas.findByText('Nothing left to ask', undefined, { timeout: 5_000 }),
    ).resolves.toBeVisible()
    await expect(
      canvas.getByText(`Rating goal step for ${IMPORTED_PROPERTY_ID}`),
    ).toBeVisible()
    await expect(args.ratingGoalStep).toHaveBeenCalledWith(
      IMPORTED_PROPERTY_ID,
      expect.any(Function),
    )
    await expectViewProperties(canvasElement, 'outline')
  },
}

/** A multi-Property import skips it: the setup strip reminds per Property. */
export const SeveralImportsSkipTheRatingGoal: Story = {
  args: {
    initialProgress: twoImported,
    importFns: {
      ...importFns,
      getPropertyImportV2Status: fn(async () => twoImported),
    } as unknown as GoogleImportFns,
    setupFns: createSetupFnsFixture({
      properties: [
        configured(IMPORTED_PROPERTY_ID, 'Studio Priority'),
        configured(SECOND_PROPERTY_ID, 'Studio Seconde'),
      ],
    }),
    ratingGoalStep: fn(ratingGoalStep),
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    await expect(
      canvas.findByText('Nothing left to ask', undefined, { timeout: 5_000 }),
    ).resolves.toBeVisible()
    await expect(canvas.queryByText(/Rating goal step for/)).toBeNull()
    await expect(args.ratingGoalStep).not.toHaveBeenCalled()
    await expectViewProperties(canvasElement, 'default')
  },
}

const FUTURE = new Date(Date.now() + 60 * 60 * 1000).toISOString()
const lease = {
  leaseRef: 'lease.story',
  expiresAt: FUTURE,
  ttlSeconds: 30,
  renewAfterMs: 10_000,
} as const
const discoveryFns = {
  ...importFns,
  listImportAccounts: fn(async () => ({
    items: [
      { accountRef: 'account.north', displayName: 'North region', role: 'primary_owner' },
    ],
    nextCursor: null,
    contentExpiresAt: FUTURE,
    authorizationLease: lease,
    contentTtlSeconds: 86_400,
  })),
  listImportCandidates: fn(async () => ({
    items: [],
    nextCursor: null,
    contentExpiresAt: FUTURE,
    authorizationLease: lease,
    contentTtlSeconds: 86_400,
  })),
  renewImportAuthorizationLease: fn(async () => lease),
} as unknown as GoogleImportFns

/**
 * Opening the import page with a connected Google account lists its Business
 * Profile accounts on the first visit. Under StrictMode the discovery hook's
 * mount, cleanup and re-mount must not turn that first answer into "no accounts".
 */
export const DiscoveryListsAccounts: Story = {
  args: { importFns: discoveryFns, initialConnectionId: connection.id },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(
      canvas.findByRole('button', { name: /north region/i }, { timeout: 5_000 }),
    ).resolves.toBeVisible()
    // An account is already connected, so the button offers a second one.
    await expect(
      canvas.getByRole('button', { name: 'Connect another account' }),
    ).toBeVisible()
    await expect(
      canvas.queryByText(/no accessible business profile accounts were found/i),
    ).toBeNull()
    // The connection is named by its Google account, not "Organization Google account".
    await expect(
      canvas.getByRole('combobox', { name: /connected google account/i }),
    ).toHaveTextContent('reviews@meridian-hotels.example')
  },
}

const confirmFns = {
  ...discoveryFns,
  listImportCandidates: fn(async () => ({
    items: [
      {
        candidateId: 'candidate-juniper',
        candidateRef: 'candidate.juniper',
        accountRef: 'account.north',
        accountDisplayName: 'North region',
        businessName: 'Juniper Street Café',
        address: '14 Rue de Rivoli, Paris',
        primaryCategory: 'Cafe',
        countryCode: 'FR',
        eligibility: { kind: 'create' },
      },
    ],
    nextCursor: null,
    contentExpiresAt: FUTURE,
    authorizationLease: lease,
    contentTtlSeconds: 86_400,
  })),
} as unknown as GoogleImportFns

// How long the details of the next answer may be shown.
let detailsLastMs = 0

/**
 * The details the page held are gone after a while. It says so and how to get them
 * back, and keeps its words short: no number of hours, nothing about storage.
 */
export const ExpiredDetailsAreLoadedAgain: Story = {
  args: {
    importFns: {
      ...discoveryFns,
      listImportAccounts: fn(async () => ({
        ...(await discoveryFns.listImportAccounts({} as never)),
        contentExpiresAt: new Date(Date.now() + detailsLastMs).toISOString(),
      })),
    } as unknown as GoogleImportFns,
    initialConnectionId: connection.id,
  },
  beforeEach: () => {
    detailsLastMs = 200
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(
      canvas.findByText('Google location details expired', undefined, { timeout: 5_000 }),
    ).resolves.toBeVisible()
    await expect(
      canvas.getByText('Rediscover locations to load them again.'),
    ).toBeVisible()
    await expect(canvasElement).not.toHaveTextContent(/hour|RepKey keeps/)
    detailsLastMs = 60 * 60 * 1000
    await userEvent.click(canvas.getByRole('button', { name: 'Rediscover locations' }))
    await expect(
      canvas.findByRole('button', { name: /north region/i }, { timeout: 5_000 }),
    ).resolves.toBeVisible()
  },
}

/** With one business account there is nothing to choose, so its locations load. */
export const OneAccountOpensItself: Story = {
  args: { importFns: confirmFns, initialConnectionId: connection.id },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(
      canvas.findAllByRole(
        'checkbox',
        { name: /select juniper street café/i },
        { timeout: 5_000 },
      ),
    ).resolves.not.toHaveLength(0)
    await expect(canvas.getByRole('button', { name: /north region/i })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
  },
}

const twoAccountFns = {
  ...confirmFns,
  listImportAccounts: fn(async () => ({
    items: [
      { accountRef: 'account.north', displayName: 'North region', role: 'primary_owner' },
      { accountRef: 'account.west', displayName: 'West region', role: 'manager' },
    ],
    nextCursor: null,
    contentExpiresAt: FUTURE,
    authorizationLease: lease,
    contentTtlSeconds: 86_400,
  })),
} as unknown as GoogleImportFns

/** With two accounts the manager says which one: nothing is opened for them. */
export const TwoAccountsWaitForAChoice: Story = {
  args: { importFns: twoAccountFns, initialConnectionId: connection.id },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const north = await canvas.findByRole(
      'button',
      { name: /north region/i },
      { timeout: 5_000 },
    )
    await expect(canvas.getByText('Choose a business account')).toBeVisible()
    await expect(
      canvas.queryByRole('checkbox', { name: /select juniper street café/i }),
    ).toBeNull()
    await userEvent.click(north)
    await expect(
      canvas.findAllByRole(
        'checkbox',
        { name: /select juniper street café/i },
        { timeout: 5_000 },
      ),
    ).resolves.not.toHaveLength(0)
  },
}

/**
 * The Google connection belongs to choosing the account and its locations. On
 * Confirm details it steps aside so the screen is only the chosen properties,
 * and going back to the locations brings it back.
 */
export const ConfirmDetailsHidesTheConnection: Story = {
  args: { importFns: confirmFns, initialConnectionId: connection.id },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const [location] = await canvas.findAllByRole(
      'checkbox',
      { name: /select juniper street café/i },
      { timeout: 5_000 },
    )
    await userEvent.click(location!)
    await expect(canvas.getByText('Google Business Profile connection')).toBeVisible()

    await userEvent.click(canvas.getByRole('button', { name: /review 1 property/i }))
    await expect(
      canvas.findByRole('heading', { name: 'Confirm details' }),
    ).resolves.toBeVisible()
    await expect(currentStep(canvasElement)).toHaveTextContent(/confirm details/i)
    await expect(canvas.queryByText('Google Business Profile connection')).toBeNull()
    await expect(
      canvas.queryByRole('combobox', { name: /connected google account/i }),
    ).toBeNull()
    // One property: its own timezone field is the only one on the screen.
    await expect(
      canvas.queryByRole('combobox', { name: /timezone for all rows/i }),
    ).toBeNull()

    await userEvent.click(canvas.getByRole('button', { name: /back to locations/i }))
    await expect(
      canvas.getByRole('combobox', { name: /connected google account/i }),
    ).toBeVisible()
  },
}

/**
 * Google answered the consent with Business Profile access left unticked. The
 * page says so once, under the connect button, as the callback's own outcome
 * rather than an import failure.
 */
export const CallbackWithoutBusinessProfileAccess: Story = {
  args: {
    importFns: discoveryFns,
    initialConnectionId: connection.id,
    initialError: 'scope_not_granted',
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(
      canvas.findByText(/tick the business profile permission on google’s screen/i),
    ).resolves.toBeVisible()
    await expect(canvas.getAllByText(/didn’t give repkey access/i)).toHaveLength(1)
    await expect(canvas.queryByText('Import unavailable')).toBeNull()
  },
}

/** Connecting is the main step again, and the notice links to where accounts are kept. */
async function expectConnectIsTheMainStep(canvasElement: HTMLElement) {
  const canvas = within(canvasElement)
  await expect(canvas.getByRole('button', { name: 'Connect Google' })).toHaveAttribute(
    'data-variant',
    'default',
  )
  await expect(canvas.getByText('Reconnect Google to continue')).toBeVisible()
  await expect(canvas.getByRole('link', { name: 'Google accounts' })).toHaveAttribute(
    'href',
    '/settings/integrations',
  )
}

/** The one account needs the person's permission again, so none can be used. */
export const OnlyAccountNeedsPermission: Story = {
  args: { connections: [{ ...connection, status: 'reauth_required' }] },
  play: async ({ canvasElement }) => expectConnectIsTheMainStep(canvasElement),
}

/** A disconnected account has no way back of its own: it is connected again here. */
export const OnlyAccountDisconnected: Story = {
  args: { connections: [{ ...connection, status: 'disconnected' }] },
  play: async ({ canvasElement }) => expectConnectIsTheMainStep(canvasElement),
}
