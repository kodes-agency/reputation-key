import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from '#/components/ui/sidebar'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '#/components/ui/dropdown-menu'
import { Building2, ChevronDown, Plus } from 'lucide-react'
import { Link } from '@tanstack/react-router'
import { usePermissions } from '#/shared/hooks/usePermissions'

type Props = Readonly<{
  properties: ReadonlyArray<{ id: string; name: string; slug: string }>
  activeProperty: Props['properties'][number] | undefined
  organizationName: string | undefined
  /** The page in view is over every Property: the tile names the Organization. */
  isAllProperties: boolean
  /**
   * Whether All properties opens somewhere other than the property list. When
   * it does not, the list entry would be a second way to the same page.
   */
  allPropertiesIsListed: boolean
  onSwitch: (propertyId: string) => void
  onSelectAllProperties: () => void
}>

const ALL_PROPERTIES = 'All properties'

/** What the tile reads as: the property in view, All properties, or a prompt. */
function tileCopy(
  activeProperty: Props['properties'][number] | undefined,
  isAllProperties: boolean,
  organizationName: string | undefined,
) {
  if (activeProperty) {
    return {
      title: activeProperty.name,
      label: activeProperty.name,
    }
  }
  if (isAllProperties) {
    return {
      title: ALL_PROPERTIES,
      label: `${organizationName ?? ALL_PROPERTIES}, all properties. Switch to a property`,
    }
  }
  return {
    title: 'Select property',
    label: 'Select property',
  }
}

export function ManagerPropertySwitcher({
  properties,
  activeProperty,
  organizationName,
  isAllProperties,
  allPropertiesIsListed,
  onSwitch,
  onSelectAllProperties,
}: Props) {
  const { setOpenMobile } = useSidebar()
  const { can } = usePermissions()
  const propertyId = activeProperty?.id
  const copy = tileCopy(activeProperty, isAllProperties, organizationName)

  function chooseScope(id: string | null) {
    setOpenMobile(false)
    if (id === null) onSelectAllProperties()
    else onSwitch(id)
  }

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton
              size="switcher"
              tooltip={copy.label}
              aria-label={copy.label}
            >
              <img
                src="/icons/reputation-key.png"
                width={21}
                height={21}
                alt=""
                className="shrink-0 rounded-md"
              />
              <span className="truncate text-[13px] font-bold tracking-tight group-data-[collapsible=icon]:hidden">
                {copy.title}
              </span>
              <ChevronDown className="ml-auto group-data-[collapsible=icon]:hidden" />
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent side="bottom" align="start" className="w-64">
            <div className="px-2 py-1.5 text-xs font-medium text-muted-foreground">
              Properties
            </div>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => chooseScope(null)}>
              <Building2 className="mr-2 size-4" />
              {ALL_PROPERTIES}
              {isAllProperties && (
                <span className="ml-auto text-xs text-muted-foreground">Active</span>
              )}
            </DropdownMenuItem>
            {properties.map((prop) => (
              <DropdownMenuItem key={prop.id} onSelect={() => chooseScope(prop.id)}>
                {prop.name}
                {prop.id === propertyId && (
                  <span className="ml-auto text-xs text-muted-foreground">Active</span>
                )}
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
            {allPropertiesIsListed ? (
              <DropdownMenuItem asChild>
                <Link to="/properties">
                  <Building2 className="mr-2 size-4" />
                  View all properties
                </Link>
              </DropdownMenuItem>
            ) : null}
            {can('property.import_gbp_v2') ? (
              <DropdownMenuItem asChild>
                <Link to="/properties/import-google">
                  <Plus className="mr-2 size-4" />
                  Import from Google
                </Link>
              </DropdownMenuItem>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  )
}
