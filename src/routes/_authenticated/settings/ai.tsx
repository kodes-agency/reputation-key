import { hasFailed, isRetrying } from '#/components/hooks/is-retrying'
import { tenantScope } from '#/shared/queries/tenant-scope'
import { useTenantScope } from '#/shared/hooks/useTenantScope'
import { MerchantAiDataHandling } from '#/contexts/identity/consent/ui/merchant-ai-data-handling'
import { MERCHANT_AI_NOTICE } from '#/contexts/identity/consent/merchant-ai-notice.contracts'
import {
  useActionMutation,
  actionFailureMessage,
} from '#/components/hooks/use-action-mutation'
import { createKeys } from '#/shared/queries/query-keys'
import type { MerchantAiNoticeUpdate } from '#/shared/merchant-ai-notice/merchant-ai-notice-announcements'
import { createFileRoute, redirect } from '@tanstack/react-router'
import { roleUnavailable } from '#/shared/auth/route-notice'
import { useQueries, useQuery, useSuspenseQuery } from '@tanstack/react-query'
import { z } from 'zod/v4'
import { Button } from '#/components/ui/button'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '#/components/ui/collapsible'
import { ChevronDown, ShieldCheck } from 'lucide-react'
import { PageHeader } from '#/components/layout/page-header'
import { trailCrumbs } from '#/components/layout/page-identity'
import { OrganizationAiOverviewPage } from '#/contexts/identity/consent/ui/organization-ai-overview-page'
import { can } from '#/shared/domain/permissions'
import {
  merchantAiOverviewQuery,
  organizationAiSpendQuery,
  reviewAnalysisProgressQuery,
} from '#/routes/-queries/route-queries'

// Old links carried `?propertyId=`; the editing now lives on the property. One
// that is not a property id is dropped, and the overview opens.
const aiOverviewSearch = z.object({ propertyId: z.uuid().optional().catch(undefined) })

export const Route = createFileRoute('/_authenticated/settings/ai')({
  staticData: { page: { title: 'AI overview', tier: 'narrow', under: 'settings' } },
  validateSearch: aiOverviewSearch,
  beforeLoad: ({ context, search }) => {
    const { role } = context
    if (!can(role, 'ai.manage')) throw roleUnavailable('AI overview', 'profile')
    if (search.propertyId) {
      throw redirect({
        to: '/properties/$propertyId/settings/ai',
        params: { propertyId: search.propertyId },
        replace: true,
      })
    }
  },
  loader: ({ context }) =>
    context.queryClient.ensureQueryData(merchantAiOverviewQuery(tenantScope(context))),
  component: AiOverviewRoute,
})

function AiOverviewRoute() {
  const scope = useTenantScope()
  const { identityKeys } = createKeys(scope)
  const markUpdateSeen = useActionMutation(
    async (update: MerchantAiNoticeUpdate) => {
      const { markMerchantAiNoticeUpdateSeenFn } =
        await import('#/contexts/identity/server/merchant-ai-notice-updates')
      await markMerchantAiNoticeUpdateSeenFn({
        data: { noticeVersion: update.noticeVersion, noticeDigest: update.noticeDigest },
      })
    },
    {
      invalidateKeys: [
        identityKeys.merchantAiNoticeUpdate(),
        identityKeys.merchantAiOverview(),
      ],
      errorMessage: actionFailureMessage("Couldn't mark this AI update as seen."),
    },
  )
  const { data: overview } = useSuspenseQuery(merchantAiOverviewQuery(scope))
  const spend = useQuery(organizationAiSpendQuery)
  const analysed = overview.properties.filter(
    (entry) =>
      entry.state === 'enabled' && entry.capabilities.includes('review_analysis'),
  )
  const progress = useQueries({
    queries: analysed.map((entry) => reviewAnalysisProgressQuery(entry.propertyId)),
  })
  const progressByProperty = new Map(
    analysed.map((entry, index) => [entry.propertyId, progress[index]?.data]),
  )

  return (
    <>
      <PageHeader
        title="AI overview"
        description="Where AI is on and what it costs. Each property has its own AI settings."
        breadcrumbs={trailCrumbs('settings', {}, 'AI overview')}
      />
      <div className="mt-6">
        <OrganizationAiOverviewPage
          overview={overview}
          onUpdateSeen={markUpdateSeen}
          spend={spend.data}
          spendFailure={
            spend.data === undefined && hasFailed(spend)
              ? { onRetry: () => void spend.refetch(), retrying: isRetrying(spend) }
              : undefined
          }
          progressByProperty={progressByProperty}
        />
      </div>
      <Collapsible className="mt-2">
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-2 text-sm font-medium">
            <ShieldCheck className="size-4 text-link" aria-hidden="true" /> AI data use
          </span>
          <CollapsibleTrigger asChild>
            <Button type="button" variant="ghost">
              Read summary
              <ChevronDown aria-hidden="true" />
            </Button>
          </CollapsibleTrigger>
        </div>
        <CollapsibleContent className="pt-4">
          <MerchantAiDataHandling
            notice={MERCHANT_AI_NOTICE}
            title="AI notice"
            showReference={false}
          />
        </CollapsibleContent>
      </Collapsible>
    </>
  )
}
