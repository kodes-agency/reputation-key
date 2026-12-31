import { getActiveOrganization } from '#/contexts/identity/server/organizations.query'
import { listProperties } from '#/contexts/property/server/properties'
import { partitionWorkspaceProperties } from '#/contexts/property/lifecycle/ui/property-workspace'

// Only a signed-in manager with an active organization can list properties.
// The authenticated layout handles a missing organization or a suspension.
export async function signInDestination() {
  const org = await getActiveOrganization().catch((error: unknown) => {
    if (error instanceof Error && 'code' in error && error.code === 'beta_role_inactive')
      return { availability: 'staff' as const }
    throw error
  })
  if (org.availability === 'staff') return { to: '/my' } as const
  if (org.availability !== 'available' || !org.organization)
    return { to: '/properties' } as const
  const { properties } = await listProperties()
  const { workspace } = partitionWorkspaceProperties(properties)
  const [only] = workspace
  return only && workspace.length === 1
    ? ({ to: '/properties/$propertyId', params: { propertyId: only.id } } as const)
    : ({ to: '/properties' } as const)
}
