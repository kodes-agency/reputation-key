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
  type PropertySetupStepTarget,
} from '#/components/features/property-setup/property-setup-steps'
import { partitionWorkspaceProperties } from '#/contexts/property/lifecycle/ui/property-workspace'
import {
  SetupGuides,
  type GuideTask,
} from '#/contexts/reporting/property-overview/ui/setup-guides'
import { setupProgress } from '#/contexts/reporting/property-overview/ui/setup-paths'
import type { PropertySetupStep } from '#/contexts/reporting/public-api'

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

/** Opens the step's guided questions where there are some, otherwise its own page. */
function StepAction({
  propertyId,
  step,
  target,
  start,
}: Readonly<{
  propertyId: string
  step: PropertySetupStep
  target: PropertySetupStepTarget
  start: (() => void) | null
}>) {
  const name = `Start ${propertySetupStepLabel(step)}`
  if (start)
    return (
      <Button variant="outline" aria-label={name} onClick={start}>
        Start
      </Button>
    )
  const isPortal = step.key === 'portal_published'
  return (
    <Button variant="outline" asChild>
      <Link
        to={target}
        params={{ propertyId }}
        search={propertySetupStepSearch(step)}
        aria-label={isPortal ? 'Open portals' : name}
      >
        {isPortal ? 'Open portals' : 'Start'}
      </Link>
    </Button>
  )
}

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
  const activeCount = workspace.filter((p) => p.lifecycleState === 'active').length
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
    const progress =
      summary &&
      [setupProgress(summary), next && propertySetupStepLabel(next)]
        .filter(Boolean)
        .join(' · ')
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
  const guideTask = (step: PropertySetupStep, start: (() => void) | null): GuideTask => {
    const target = propertySetupStepTarget(step)
    const allowed =
      step.status === 'pending' &&
      (step.key !== 'reply_language' || can('property.update')) &&
      (step.key !== 'ai_decision' || can('ai.manage')) &&
      (step.key !== 'portal_published' ||
        (property.lifecycleState === 'active' &&
          can('portal.read') &&
          has('portal.read'))) &&
      (step.key !== 'responsible_manager' ||
        (can('member.list') && can('property.update')))
    return {
      ...step,
      label: propertySetupStepLabel(step),
      action:
        allowed && target ? (
          <StepAction propertyId={propertyId} step={step} target={target} start={start} />
        ) : null,
    }
  }
  return (
    <GuidedSetup
      key={propertyId}
      locations={property.lifecycleState === 'active' ? [property] : []}
      current
      steps={setup.steps}
      viewerUserId={user.id}
    >
      {(paths, start) => (
        <SetupGuides
          propertyId={propertyId}
          name={property.name}
          inbox={canOpenInbox ? (canReply ? 'reply' : 'read') : null}
          invitation={property.lifecycleState === 'active' ? invitation : null}
          tasks={setup.steps.map((step) => guideTask(step, start(step.key)))}
          others={others}
          activeCount={activeCount}
        >
          {paths}
        </SetupGuides>
      )}
    </GuidedSetup>
  )
}
