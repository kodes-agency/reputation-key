import { GuidedSetup, useSetupInvitation } from '../../-guided-setup'
import { createFileRoute, Link } from '@tanstack/react-router'
import { useQuery, useSuspenseQuery } from '@tanstack/react-query'
import { Button } from '#/components/ui/button'
import { usePermissions } from '#/shared/hooks/usePermissions'
import { useCapabilities } from '#/shared/hooks/useCapabilities'
import {
  propertiesQuery,
  propertyQuery,
  propertySetupQuery,
  propertySetupSummariesQuery,
} from '#/routes/-queries/route-queries'
import {
  propertySetupStepLabel,
  propertySetupStepTarget,
  propertySetupStepSearch,
} from '#/components/features/property-setup/property-setup-steps'
import { partitionWorkspaceProperties } from '#/contexts/property/lifecycle/ui/property-workspace'
import {
  SetupGuides,
  type GuideTask,
} from '#/contexts/reporting/property-overview/ui/setup-guides'

export const Route = createFileRoute('/_authenticated/properties/$propertyId/setup')({
  staticData: {
    page: {
      title: 'Setup & guides',
      crumb: 'Setup & guides',
      tier: 'dashboard',
      under: 'property',
    },
  },
  loader: async ({ context, params }) => {
    await context.queryClient.ensureQueryData(propertySetupQuery(params.propertyId))
  },
  component: SetupRoute,
})

function SetupRoute() {
  const { propertyId } = Route.useParams()
  const {
    data: { property },
  } = useSuspenseQuery(propertyQuery(propertyId))
  const { data: setup } = useSuspenseQuery(propertySetupQuery(propertyId))
  const { data: list } = useQuery(propertiesQuery)
  // A removed property has no setup left to finish.
  const { workspace } = partitionWorkspaceProperties(list?.properties ?? [])
  const otherProperties = workspace.filter((p) => p.id !== propertyId)
  const { data: summaries } = useQuery({
    ...propertySetupSummariesQuery,
    enabled: otherProperties.length > 0,
  })
  const { can } = usePermissions()
  const { has } = useCapabilities()
  const byProperty = new Map(summaries?.map((entry) => [String(entry.propertyId), entry]))
  const others = otherProperties.map((p) => {
    const summary = byProperty.get(p.id)
    const next = summary?.nextStep
    const progress = summary
      ? summary.completedCount === summary.stepCount
        ? 'All set up'
        : [
            `${summary.completedCount} of ${summary.stepCount} done`,
            next && propertySetupStepLabel(next),
          ]
            .filter(Boolean)
            .join(' · ')
      : undefined
    return { id: p.id, name: p.name, progress }
  })
  const canOpenInbox = can('inbox.read') && has('inbox.use')
  const canReply =
    property.lifecycleState === 'active' &&
    setup.steps.some(
      (step) => step.key === 'google_linked' && step.status === 'complete',
    ) &&
    can('review.read') &&
    can('reply.manage') &&
    has('property.publish_reply')
  const { user } = Route.useRouteContext()
  const invitation = useSetupInvitation()
  const tasks: GuideTask[] = setup.steps.map((step) => {
    const target = propertySetupStepTarget(step)
    const allowed =
      step.status === 'pending' &&
      (step.key !== 'reply_language' || can('property.update')) &&
      (step.key !== 'ai_decision' || can('ai.manage')) &&
      (step.key !== 'portal_published' ||
        (property.lifecycleState === 'active' &&
          can('portal.read') &&
          has('portal.read'))) &&
      (step.key !== 'reply_voice' ||
        (can('reply_library.manage') && has('property.publish_reply'))) &&
      (step.key !== 'responsible_manager' ||
        (can('member.list') && can('property.update')))
    const label = propertySetupStepLabel(step)
    return {
      ...step,
      label,
      action:
        allowed && target ? (
          <Button variant="secondary" asChild>
            <Link
              to={target}
              params={{ propertyId }}
              search={propertySetupStepSearch(step)}
              aria-label={
                step.key === 'portal_published' ? 'Open portals' : `Start ${label}`
              }
            >
              {step.key === 'portal_published' ? 'Open portals' : 'Start'}
            </Link>
          </Button>
        ) : null,
    }
  })
  return (
    <GuidedSetup
      key={propertyId}
      locations={property.lifecycleState === 'active' ? [property] : []}
      current
      viewerUserId={user.id}
    >
      {(paths) => (
        <SetupGuides
          propertyId={propertyId}
          name={property.name}
          inbox={canOpenInbox ? (canReply ? 'reply' : 'read') : null}
          invitation={property.lifecycleState === 'active' ? invitation : null}
          tasks={tasks}
          others={others}
        >
          {paths}
        </SetupGuides>
      )}
    </GuidedSetup>
  )
}
