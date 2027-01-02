import { createFileRoute, Outlet } from '@tanstack/react-router'
import { useSuspenseQuery } from '@tanstack/react-query'
import { PageShell } from '#/components/layout/page-shell'
import { SectionNavLayout } from '#/components/ui/section-nav-layout'
import { WorkspaceSettingsNav } from '#/components/layout/workspace-settings-nav'
import {
  isSettingsList,
  useWorkspaceProperty,
} from '#/components/layout/workspace-property'
import { useRenderedPathname } from '#/components/layout/rendered-location'
import { partitionWorkspaceProperties } from '#/contexts/property/lifecycle/ui/property-workspace'
import { propertiesQuery } from '#/routes/-queries/route-queries'
import { hasRole } from '#/shared/domain/roles'

export const Route = createFileRoute('/_authenticated/settings')({
  component: SettingsLayout,
})

function SettingsLayout() {
  const { role } = Route.useRouteContext()
  const pathname = useRenderedPathname()
  // The list is the menu itself, so none stands beside it.
  if (!hasRole(role, 'PropertyManager') || isSettingsList(pathname))
    return (
      <PageShell tier="narrow">
        <Outlet />
      </PageShell>
    )
  return <ManagerSettings />
}

function ManagerSettings() {
  const { data } = useSuspenseQuery(propertiesQuery)
  const { workspace: properties, removed } = partitionWorkspaceProperties(data.properties)
  const property = useWorkspaceProperty(properties, removed)
  return (
    <PageShell tier="dashboard">
      <SectionNavLayout frame="inline">
        <WorkspaceSettingsNav property={property} propertyCount={properties.length} />
        <div className="min-w-0">
          <PageShell tier="narrow" align="start">
            <Outlet />
          </PageShell>
        </div>
      </SectionNavLayout>
    </PageShell>
  )
}
