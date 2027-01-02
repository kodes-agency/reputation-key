import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react'
import { expect, fn, userEvent, within } from 'storybook/test'
import type {
  ImportAccountDto,
  ImportCandidateDto,
} from '#/contexts/integration/public-api'
import { GoogleImportDiscoveryPanel } from './google-import-discovery-panel'
import {
  filterLoadedCandidates,
  toggleSelectedCandidate,
} from './google-import-selection'

const accounts: readonly ImportAccountDto[] = [
  { accountRef: 'account.north', displayName: 'North region', role: 'primary_owner' },
  { accountRef: 'account.west', displayName: 'West region', role: 'manager' },
]

const candidates: readonly ImportCandidateDto[] = [
  {
    candidateId: 'candidate-meridian',
    candidateRef: 'candidate.meridian',
    accountRef: 'account.north',
    accountDisplayName: 'North region',
    businessName: 'The Meridian Grand Resort',
    address: '100 Harbor Boulevard, San Francisco, CA',
    primaryCategory: 'Hotel',
    countryCode: 'US',
    eligibility: { kind: 'create' },
  },
  {
    candidateId: 'candidate-cafe',
    candidateRef: 'candidate.cafe',
    accountRef: 'account.north',
    accountDisplayName: 'North region',
    businessName: 'Juniper Street Café',
    address: '28 Juniper Street, Oakland, CA',
    primaryCategory: 'Cafe',
    countryCode: 'US',
    eligibility: { kind: 'create' },
  },
  {
    candidateId: 'candidate-existing',
    candidateRef: null,
    accountRef: 'account.north',
    accountDisplayName: 'North region',
    businessName: 'Riverside Suites',
    address: '2 River Walk, Sacramento, CA',
    primaryCategory: 'Hotel',
    countryCode: 'US',
    eligibility: {
      kind: 'already_imported',
      propertyId: '10000000-0000-4000-8000-000000000001' as never,
    },
  },
  {
    candidateId: 'candidate-unverified',
    candidateRef: null,
    accountRef: 'account.north',
    accountDisplayName: 'North region',
    businessName: 'Lantern Lane Language School',
    address: '14 Lantern Lane, Berkeley, CA',
    primaryCategory: 'Language school',
    countryCode: 'US',
    eligibility: { kind: 'verification_required' },
  },
]

function DiscoveryHarness() {
  const [selectedAccountRef, setSelectedAccountRef] = useState<string | null>(
    'account.north',
  )
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [search, setSearch] = useState('')
  const filtered = filterLoadedCandidates(candidates, search)

  return (
    <GoogleImportDiscoveryPanel
      accounts={accounts}
      candidates={filtered}
      selectedAccountRef={selectedAccountRef}
      selectedIds={selectedIds}
      search={search}
      isLoadingAccounts={false}
      isLoadingMoreAccounts={false}
      hasMoreAccounts
      isLoadingCandidates={false}
      isLoadingMoreCandidates={false}
      hasMoreCandidates
      accountsError={null}
      onRecoverCandidates={null}
      candidatesError={null}
      selectAllError={null}
      isSelectingAll={false}
      onSearchChange={setSearch}
      onSelectAccount={setSelectedAccountRef}
      onToggleCandidate={(candidate, checked) => {
        const result = toggleSelectedCandidate(selectedIds, candidate, checked)
        setSelectedIds(new Set(result.selectedIds))
      }}
      onToggleLoaded={(checked) => {
        setSelectedIds(
          checked
            ? new Set(
                filtered
                  .filter((candidate) => candidate.candidateRef !== null)
                  .map((candidate) => candidate.candidateId),
              )
            : new Set(),
        )
      }}
      onSelectAllEligible={() => {}}
      onLoadMoreAccounts={() => {}}
      onLoadMoreCandidates={() => {}}
      onReview={() => {}}
    />
  )
}

const meta: Meta<typeof GoogleImportDiscoveryPanel> = {
  title: 'Integration/GoogleImport/DiscoveryPanel',
  component: GoogleImportDiscoveryPanel,
  parameters: { layout: 'padded' },
}
export default meta
type Story = StoryObj<typeof GoogleImportDiscoveryPanel>

export const Loaded: Story = {
  render: () => <DiscoveryHarness />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getAllByText('The Meridian Grand Resort')[0]).toBeVisible()
    await expect(
      canvas.getByRole('button', { name: /review properties/i }),
    ).toBeDisabled()
    await userEvent.click(
      canvas.getAllByRole('checkbox', { name: /select the meridian/i })[0]!,
    )
    await expect(canvas.getByRole('button', { name: /review 1 property/i })).toBeEnabled()
    await expect(canvas.getByText('1 selected · 4 shown')).toBeVisible()
    await expect(
      canvas.getByText('“Select all” loads the remaining locations first.'),
    ).toBeVisible()
    await userEvent.type(
      canvas.getByRole('searchbox', { name: /search locations/i }),
      'café',
    )
    await expect(canvas.getAllByText('Juniper Street Café')[0]).toBeVisible()
    await expect(canvasElement.scrollWidth).toBeLessThanOrEqual(canvasElement.clientWidth)
  },
}

/** A search that finds nothing offers the way back: the one Clear control, with the field's own X beside it. */
export const SearchFindsNothing: Story = {
  render: () => <DiscoveryHarness />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const box = canvas.getByRole('searchbox', { name: /search locations/i })
    await userEvent.type(box, 'zzzz')
    await expect(canvas.getByText('No locations match')).toBeVisible()
    const panel = within(
      canvasElement.querySelector<HTMLElement>('[data-slot="empty-state"]')!,
    )
    // No filters here, so it does not promise to clear any.
    await userEvent.click(panel.getByRole('button', { name: 'Clear search' }))
    await expect(box).toHaveValue('')
    await expect(canvas.getAllByText('Juniper Street Café')[0]).toBeVisible()
  },
}

export const Loading: Story = {
  args: {
    accounts: [],
    candidates: [],
    selectedAccountRef: null,
    selectedIds: new Set(),
    search: '',
    isLoadingAccounts: true,
    isLoadingMoreAccounts: false,
    hasMoreAccounts: false,
    isLoadingCandidates: false,
    isLoadingMoreCandidates: false,
    hasMoreCandidates: false,
    accountsError: null,
    candidatesError: null,
    onRecoverCandidates: null,
    selectAllError: null,
    isSelectingAll: false,
    onSearchChange: () => {},
    onSelectAccount: () => {},
    onToggleCandidate: () => {},
    onToggleLoaded: () => {},
    onSelectAllEligible: () => {},
    onLoadMoreAccounts: () => {},
    onLoadMoreCandidates: () => {},
    onReview: () => {},
  },
}

/**
 * The only business account can open by itself and hold nothing, for example after
 * signing in with the wrong Google account: the panel says so and what to do.
 */
export const AccountWithoutLocations: Story = {
  args: {
    ...Loading.args,
    accounts: [accounts[0]!],
    selectedAccountRef: 'account.north',
    isLoadingAccounts: false,
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByText('No locations in this account')).toBeVisible()
    await expect(
      canvas.getByText(
        'Choose another business account, or connect the Google account that manages your business.',
      ),
    ).toBeVisible()
    await expect(canvas.queryByRole('button', { name: 'Clear search' })).toBeNull()
  },
}

export const ProviderUnavailable: Story = {
  args: {
    ...Loading.args,
    isLoadingAccounts: false,
    accountsError: 'Google Business Profile is temporarily unavailable.',
  },
}

// An expired discovery handle is the state the operator actually lands in: the
// account list still resolves, the location page does not, and clicking the
// same account again can never clear it. The surface that reports the failure
// has to own the restart.
export const ExpiredDiscoveryHandle: Story = {
  args: {
    ...Loading.args,
    accounts,
    selectedAccountRef: 'account.north',
    isLoadingAccounts: false,
    candidatesError:
      'This discovery page expired. Start again to fetch current locations.',
    onRecoverCandidates: fn().mockName('onRecoverCandidates'),
  },
  play: async ({ args, canvas }) => {
    await expect(canvas.getByText(/this discovery page expired/i)).toBeVisible()

    await userEvent.click(canvas.getByRole('button', { name: /rediscover locations/i }))

    await expect(args.onRecoverCandidates).toHaveBeenCalled()
  },
}

// A failure a restart cannot clear must not offer one.
export const UnrecoverableCandidateFailure: Story = {
  args: {
    ...Loading.args,
    accounts,
    selectedAccountRef: 'account.north',
    isLoadingAccounts: false,
    candidatesError: 'Google rejected the request for this account.',
    onRecoverCandidates: null,
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByText(/google rejected the request/i)).toBeVisible()
    await expect(
      canvas.queryByRole('button', { name: /rediscover locations/i }),
    ).toBeNull()
  },
}

/** Google does not always say what the role is; then the row names only the account. */
export const UnknownRoleIsNotPrinted: Story = {
  args: {
    ...Loading.args,
    accounts: [
      { accountRef: 'account.east', displayName: 'East region', role: 'unknown' },
    ],
    isLoadingAccounts: false,
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByRole('button', { name: 'East region' })).toBeVisible()
    await expect(canvas.queryByText(/unknown/i)).toBeNull()
  },
}
