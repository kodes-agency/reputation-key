import { BackLink } from '#/components/ui/back-link'
import { SectionNav } from '#/components/ui/section-nav'
import type { SectionNavItem } from '#/components/ui/section-nav-types'
import { canOpenPropertyTeam } from './manager-nav-items'
import { useCapabilities } from '#/shared/hooks/useCapabilities'
import { usePermissions } from '#/shared/hooks/usePermissions'
import { useRenderedPathname } from './rendered-location'
import {
  appLocationStore,
  propertySettingsOrigin,
  useAppLocationOwner,
} from './shell-continuity'
import { useWorkspaceAccounts } from './settings-sidebar'
import { propertySettingsNavItems } from '#/contexts/property/profile/ui/settings/property-settings-nav'
import {
  activePropertySettingsSection,
  visiblePropertySettingsSections,
} from '#/contexts/property/profile/ui/settings/property-settings-sections'

// Account pages share the same menu as property pages. The explicit URL still
// decides which data is fetched. A property carried here only supplies links.
export function WorkspaceSettingsNav({
  property,
  propertyCount,
}: Readonly<{
  property: Readonly<{ id: string; name: string }> | undefined
  propertyCount: number
}>) {
  const { can } = usePermissions()
  const { has } = useCapabilities()
  const pathname = useRenderedPathname()
  const origin = appLocationStore.get(useAppLocationOwner())
  const back =
    property && pathname.startsWith('/properties/')
      ? propertySettingsOrigin(origin, property.id)
      : origin
  const accounts = useWorkspaceAccounts(propertyCount)
  const items: SectionNavItem[] = []
  if (property) {
    const sections = visiblePropertySettingsSections(can)
    for (const entry of propertySettingsNavItems(property.id, sections)) {
      if (entry.key === 'people' && !canOpenPropertyTeam(can, has)) continue
      if (entry.key === 'danger' && !can('organization.update')) continue
      items.push({
        ...entry,
        group: property.name,
        summary: undefined,
      })
    }
  }
  items.push(...accounts)
  return (
    <div className="min-w-0 @3xl:self-stretch">
      <BackLink
        label="Back to app"
        to={back?.pathname ?? '/properties'}
        search={back?.search}
      />
      <SectionNav
        aria-label="Settings navigation"
        items={items}
        current={activePropertySettingsSection(pathname) ?? pathname}
      />
    </div>
  )
}
