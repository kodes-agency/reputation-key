import { tenantScope } from '#/shared/queries/tenant-scope'
import { useTenantScope } from '#/shared/hooks/useTenantScope'
import { createFileRoute, Link } from '@tanstack/react-router'
import { ArrowLeft, ChevronRight, FileText } from 'lucide-react'
import { TouchInlineLink } from '#/components/ui/inline-touch-link'
import { ROW_LINK_SURFACE } from '#/components/ui/row-link'
import { visiblePropertySettingsSections } from '#/contexts/property/profile/ui/settings/property-settings-sections'
import { useQuery, useSuspenseQuery } from '@tanstack/react-query'
import { useActionMutation } from '#/components/hooks/use-action-mutation'
import { MerchantAiPropertyAuthorization } from '#/contexts/identity/consent/ui/merchant-ai-property-authorization'
import {
  MerchantAiReadOnlyCard,
  merchantAiReadOnlyState,
} from '#/contexts/identity/consent/ui/merchant-ai-read-only-card'
import { propertyAiIsOn } from '#/components/features/property-setup/property-setup-steps'
import { ReviewAnalysisProgressCard } from '#/contexts/ai/replay/ui/review-analysis-progress-card'
import {
  changeMerchantAiCapabilitiesFn,
  enableMerchantAiFn,
  revokeMerchantAiFn,
} from '#/contexts/identity/server/merchant-ai'
import { propertyQuery, propertySetupQuery } from '#/routes/-queries/route-queries'
import { roleUnavailable } from '#/shared/auth/route-notice'
import { can } from '#/shared/domain/permissions'
import { usePermissions } from '#/shared/hooks/usePermissions'
import { aiKeys, inboxKeys, propertyKeys, createKeys } from '#/shared/queries/query-keys'
import {
  merchantAiAuthorizationQuery,
  reviewAnalysisProgressQuery,
} from '../-settings-queries'

export const Route = createFileRoute(
  '/_authenticated/properties/$propertyId/settings/ai',
)({
  beforeLoad: ({ context }) => {
    const { role } = context
    // An AccountAdmin changes AI here and a manager who drafts with it reads the
    // state; the nav shows the section to the same two (property-settings-sections.ts).
    // Anyone else followed a stale link.
    if (!can(role, 'ai.manage') && !can(role, 'ai.reply.generate')) {
      throw roleUnavailable('AI settings', 'propertySettings')
    }
  },
  loader: async ({ params: { propertyId }, context }) => {
    const { role } = context
    // Only an AccountAdmin reads the authorization; a manager reads the state from
    // the property's setup, which the settings layout already loads.
    if (can(role, 'ai.manage')) {
      await context.queryClient.ensureQueryData(
        merchantAiAuthorizationQuery(tenantScope(context), propertyId),
      )
    }
  },
  component: PropertyAiSettings,
})

/**
 * Whether AI is on is an AccountAdmin's decision, so the consent controls are
 * theirs. A PropertyManager, who drafts with AI but cannot change it, reads the
 * state and who decides instead of being refused.
 */
function PropertyAiSettings() {
  const { can: canDo } = usePermissions()
  const { propertyId } = Route.useParams()
  const canManage = canDo('ai.manage')
  const replies = visiblePropertySettingsSections(canDo).find(
    (section) => section.key === 'replies',
  )
  return (
    <div className="min-w-0 space-y-6">
      {canManage ? <PropertyAiConsent /> : <PropertyAiReadOnly />}
      {replies ? (
        <Link
          to="/properties/$propertyId/settings/replies"
          params={{ propertyId }}
          className={`flex items-center gap-3 border-y py-4 ${ROW_LINK_SURFACE}`}
        >
          <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-accent text-link">
            <FileText className="size-4" aria-hidden="true" />
          </span>
          <span className="flex-1 space-y-1">
            <span className="block text-sm font-medium">{replies.label}</span>
            <span className="block text-xs text-muted-foreground">
              {replies.description}
            </span>
          </span>
          <ChevronRight className="size-4 text-muted-foreground" aria-hidden="true" />
        </Link>
      ) : null}
      {canManage ? (
        <TouchInlineLink to="/settings/ai" className="gap-2 text-sm">
          <ArrowLeft className="size-4" aria-hidden="true" />
          Back to AI overview
        </TouchInlineLink>
      ) : null}
    </div>
  )
}

function PropertyAiReadOnly() {
  const { propertyId } = Route.useParams()
  const { data: propertyData } = useSuspenseQuery(propertyQuery(propertyId))
  const { data: setup, isError } = useQuery(propertySetupQuery(propertyId))
  const isOn = propertyAiIsOn(setup)
  const { data: progress } = useQuery({
    ...reviewAnalysisProgressQuery(propertyId),
    enabled: isOn === true,
  })

  return (
    <>
      <MerchantAiReadOnlyCard
        propertyName={propertyData.property.name}
        state={merchantAiReadOnlyState(isOn, isError)}
      />
      {/* Its off copy tells a reader to turn analysis on above, which a manager cannot. */}
      {isOn === true && progress?.status !== 'disabled' ? (
        <ReviewAnalysisProgressCard progress={progress} />
      ) : null}
    </>
  )
}

function PropertyAiConsent() {
  const scope = useTenantScope()
  const { identityKeys } = createKeys(scope)
  const { propertyId } = Route.useParams()
  const { data: propertyData } = useSuspenseQuery(propertyQuery(propertyId))
  const { data: authorization } = useSuspenseQuery(
    merchantAiAuthorizationQuery(scope, propertyId),
  )
  const { data: progress } = useQuery(reviewAnalysisProgressQuery(propertyId))
  const afterChange = [
    identityKeys.merchantAiAuthorization(propertyId),
    identityKeys.merchantAiOverview(),
    aiKeys.reviewAnalysisProgress(propertyId),
    propertyKeys.setup(propertyId),
    propertyKeys.setupSummaries(),
    inboxKeys.details(),
  ]
  const enable = useActionMutation(enableMerchantAiFn, {
    successMessage: 'AI features enabled for this property',
    invalidateKeys: afterChange,
  })
  const change = useActionMutation(changeMerchantAiCapabilitiesFn, {
    successMessage: 'Feature access saved',
    invalidateKeys: afterChange,
  })
  const revoke = useActionMutation(revokeMerchantAiFn, {
    successMessage: 'AI features turned off for this property',
    invalidateKeys: afterChange,
  })

  return (
    <>
      {authorization.authorization ? (
        <MerchantAiPropertyAuthorization
          key={`${propertyId}:${authorization.authorization.stateVersion}`}
          property={propertyData.property}
          snapshot={authorization.authorization}
          notice={authorization.notice}
          enable={enable}
          change={change}
          revoke={revoke}
        />
      ) : null}
      <ReviewAnalysisProgressCard progress={progress} />
    </>
  )
}
