import { createFileRoute, redirect } from '@tanstack/react-router'
import { useSuspenseQuery } from '@tanstack/react-query'
import { NAV_LABEL } from '#/components/layout/nav-labels'
import { PageHeader } from '#/components/layout/page-header'
import { useWorkspaceProperty } from '#/components/layout/workspace-property'
import { WorkspaceSettingsNav } from '#/components/layout/workspace-settings-nav'
import { partitionWorkspaceProperties } from '#/contexts/property/lifecycle/ui/property-workspace'
import { propertiesQuery } from '#/routes/-queries/route-queries'
import { hasRole } from '#/shared/domain/roles'

export const Route = createFileRoute('/_authenticated/settings/')({
  staticData: {
    page: { title: NAV_LABEL.settings, tier: 'narrow', loading: 'list', headerLines: 0 },
  },
  // Only a manager has this list; other roles move between pages by their sidebar.
  beforeLoad: ({ context }) => {
    if (!hasRole(context.role, 'PropertyManager')) {
      throw redirect({ to: '/settings/profile' })
    }
  },
  component: SettingsList,
})

function SettingsList() {
  const { data } = useSuspenseQuery(propertiesQuery)
  const { workspace, removed } = partitionWorkspaceProperties(data.properties)
  const property = useWorkspaceProperty(workspace, removed)
  return (
    <>
      <PageHeader title={NAV_LABEL.settings} />
      <WorkspaceSettingsNav list property={property} propertyCount={workspace.length} />
    </>
  )
}
