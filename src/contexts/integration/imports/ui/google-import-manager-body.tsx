import type { GoogleConnectionDto } from '#/contexts/integration/public-api'
import { Alert, AlertDescription, AlertTitle } from '#/components/ui/alert'
import { Button } from '#/components/ui/button'
import { InlineLink } from '#/components/ui/inline-link'
import { GoogleImportDiscoveryPanel } from './google-import-discovery-panel'
import {
  discoveryErrorIsRecoverable,
  discoveryErrorMessage,
} from './google-import-error-messages'
import { GoogleImportReviewForm } from './google-import-review-form'
import { isConfirmingDetails } from './google-import-selection'
import type {
  GoogleImportDiscoveryController,
  GoogleImportReviewFormApi,
} from './google-import-manager-contract'

type Props = Readonly<{
  connections: readonly GoogleConnectionDto[]
  discovery: GoogleImportDiscoveryController
  reviewForm: GoogleImportReviewFormApi
  startPending: boolean
  startError: string | null
}>

function visibleError(error: unknown): string | null {
  if (!error) return null
  return discoveryErrorMessage(error)
}

/** Shown for every way the details go: their time, the page's authorization, access. */
function ClearedContentNotice({ onResume }: Readonly<{ onResume: () => void }>) {
  return (
    <Alert variant="info">
      <AlertTitle>Google location details expired</AlertTitle>
      <AlertDescription className="space-y-3">
        <p>Rediscover locations to load them again.</p>
        <Button type="button" variant="outline" onClick={onResume}>
          Rediscover locations
        </Button>
      </AlertDescription>
    </Alert>
  )
}

/**
 * The one region of the import screen that swaps wholesale: connection
 * prerequisites, the cleared-content notice, the review form, or the discovery
 * panel. Early returns keep the precedence order explicit — the first
 * unsatisfied prerequisite wins, exactly as the nested ternary chain did.
 */
export function GoogleImportManagerBody({
  connections,
  discovery,
  reviewForm,
  startPending,
  startError,
}: Props) {
  if (connections.length === 0) {
    return (
      <Alert variant="info">
        <AlertTitle>Connect Google to import properties</AlertTitle>
        <AlertDescription>Use the connection button above.</AlertDescription>
      </Alert>
    )
  }

  if (!connections.some((connection) => connection.status === 'active')) {
    return (
      <Alert variant="warning">
        <AlertTitle>Reconnect Google to continue</AlertTitle>
        <AlertDescription>
          <p>
            No connected Google account works right now. Connect Google again above, or
            open{' '}
            <InlineLink to="/settings/integrations" underline="always">
              Google accounts
            </InlineLink>{' '}
            to see which one needs attention.
          </p>
        </AlertDescription>
      </Alert>
    )
  }

  if (!discovery.contentActive) {
    return <ClearedContentNotice onResume={discovery.resumeDiscovery} />
  }

  if (isConfirmingDetails(discovery)) {
    return (
      <GoogleImportReviewForm
        form={reviewForm}
        onBack={() => discovery.setStep('discover')}
        isSubmitting={startPending}
        submitError={startError}
      />
    )
  }

  return (
    <GoogleImportDiscoveryPanel
      accounts={discovery.accounts}
      candidates={discovery.visibleCandidates}
      selectedAccountRef={discovery.accountRef}
      selectedIds={discovery.selectedIds}
      search={discovery.search}
      isLoadingAccounts={discovery.accountsQuery.isPending}
      isLoadingMoreAccounts={discovery.accountsQuery.isFetchingNextPage}
      hasMoreAccounts={discovery.accountsQuery.hasNextPage}
      isLoadingCandidates={discovery.candidatesQuery.isPending}
      isLoadingMoreCandidates={discovery.candidatesQuery.isFetchingNextPage}
      hasMoreCandidates={discovery.candidatesQuery.hasNextPage}
      accountsError={visibleError(discovery.accountsQuery.error)}
      candidatesError={visibleError(discovery.candidatesQuery.error)}
      onRecoverCandidates={
        discoveryErrorIsRecoverable(discovery.candidatesQuery.error)
          ? discovery.resumeDiscovery
          : null
      }
      selectAllError={discovery.selectAllError}
      isSelectingAll={discovery.selectAllPending}
      onSearchChange={discovery.setSearch}
      onSelectAccount={discovery.selectAccount}
      onToggleCandidate={discovery.toggleCandidate}
      onToggleLoaded={discovery.toggleLoaded}
      onSelectAllEligible={() => void discovery.selectAllEligible()}
      onLoadMoreAccounts={() => void discovery.accountsQuery.fetchNextPage()}
      onLoadMoreCandidates={() => void discovery.candidatesQuery.fetchNextPage()}
      onReview={discovery.review}
    />
  )
}
