import { BackLink } from '#/components/ui/back-link'
import { SectionNav } from '#/components/ui/section-nav'
import type { SectionNavItem } from '#/components/ui/section-nav-types'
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
  list = false,
}: Readonly<{
  property: Readonly<{ id: string; name: string }> | undefined
  propertyCount: number
  /** The menu as a page of its own, with nothing beside it. */
  list?: boolean
}>) {
  const { can } = usePermissions()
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
      if (entry.key === 'danger' && !can('organization.update')) continue
      items.push({
        ...entry,
        // On the list the bar above already names the property.
        group: list ? 'This property' : property.name,
        summary: undefined,
      })
    }
  }
  items.push(...accounts)
  if (list) {
    return (
      <SectionNav
        aria-label="Settings navigation"
        frame="list"
        items={items}
        current={null}
      />
    )
  }
  // A phone moves between settings pages through the bar, so the menu is not drawn.
  return (
    <div className="min-w-0 max-md:hidden @3xl:self-stretch">
      <BackLink
        flush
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
