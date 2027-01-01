import { createFileRoute } from '@tanstack/react-router'
import { useQuery, useSuspenseQuery } from '@tanstack/react-query'
import {
  propertiesQuery,
  propertySetupSummariesQuery,
} from '#/routes/-queries/route-queries'
import { roleUnavailable } from '#/shared/auth/route-notice'
import { can } from '#/shared/domain/permissions'
import { usePermissions } from '#/shared/hooks/usePermissions'
import { useCapabilities } from '#/shared/hooks/useCapabilities'
import { WorkspaceGuides } from '#/contexts/reporting/property-overview/ui/setup-paths'
import { GuidedSetup } from './-guided-setup'

export const Route = createFileRoute('/_authenticated/setup')({
  staticData: { page: { title: 'Setup & guides', tier: 'dashboard' } },
  beforeLoad: ({ context }) => {
    if (!can(context.role, 'property.read'))
      throw roleUnavailable('Setup & guides', 'profile')
  },
  loader: async ({ context }) => {
    await context.queryClient.ensureQueryData(propertiesQuery)
  },
  component: WorkspaceSetup,
})

function WorkspaceSetup() {
  const { user, activeOrganization } = Route.useRouteContext()
  const { can: allowed } = usePermissions()
  const { has } = useCapabilities()
  const { data: list } = useSuspenseQuery(propertiesQuery)
  const active = list.properties.filter((p) => p.lifecycleState === 'active')
  const { data: summaries } = useQuery({
    ...propertySetupSummariesQuery,
    enabled: active.length > 0,
  })
  const byId = new Map(summaries?.map((entry) => [String(entry.propertyId), entry]))
  const locations = active.map(({ id, name }) => {
    const summary = byId.get(id)
    return {
      id,
      name,
      progress: summary
        ? `${summary.completedCount} of ${summary.stepCount} steps`
        : undefined,
    }
  })
  const importAllowed = allowed('property.import_gbp_v2') && has('property.import_gbp_v2')
  return (
    <GuidedSetup key={activeOrganization.id} locations={locations} viewerUserId={user.id}>
      {(paths) => (
        <WorkspaceGuides locations={locations} importAllowed={importAllowed}>
          {paths ?? (
            <p>
              {importAllowed
                ? 'Your active properties will appear here.'
                : 'Ask an account admin for access to an active property.'}
            </p>
          )}
        </WorkspaceGuides>
      )}
    </GuidedSetup>
  )
}
