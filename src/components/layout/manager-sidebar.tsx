import { useCapabilities } from '#/shared/hooks/useCapabilities'
import { useNavigate } from '@tanstack/react-router'
import { BookOpen, QrCode, Menu } from 'lucide-react'
import { usePermissions } from '#/shared/hooks/usePermissions'
import { WorkspaceSearch } from './workspace-search'
import { isPersonalPage } from './shell-continuity'
import { useWorkspaceProperty } from './workspace-property'
import {
  Sidebar,
  useSidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
} from '#/components/ui/sidebar'
import { Button } from '#/components/ui/button'
import { NavLink } from '#/components/ui/nav-link'
import { useInboxScopeNavigation } from '#/contexts/reputation/inbox/ui/page/use-inbox-scope-navigation'
import { useRenderedPathname } from './rendered-location'
import {
  currentRow,
  ManagerNavItems,
  managerGroups,
  rowOfSection,
  type ManagerDestination,
} from './manager-nav-items'
import { PropertyDestination, useAnsweredFocus } from './nav-items-shared'
import { isTeamForAll } from './phone-bar'
import { ManagerPropertySwitcher } from './manager-property-switcher'
import { isOrganisationView, organisationViewFor } from './organisation-scope'
import type { getLastVisitCountFn } from '#/contexts/reputation/server/inbox'

type Props = Readonly<{
  account?: React.ReactNode
  removed?: readonly { id: string; name: string; slug: string }[] | undefined
  properties: ReadonlyArray<{
    id: string
    name: string
    slug: string
    address?: string | null
  }>
  organizationName?: string | undefined
  hasPersonalPortal?: boolean | undefined
  getLastVisitCount: typeof getLastVisitCountFn
}>

// The section a pathname belongs to; asked of the page ON SCREEN (`rendered-location`).
function sectionForPathname(pathname: string): string {
  if (pathname === '/setup' || pathname === '/setup/') return 'setup'
  if (pathname.startsWith('/settings')) return 'settings'
  if (isPersonalPage(pathname)) return ''
  if (pathname === '/inbox' || pathname.startsWith('/inbox')) return 'inbox'
  // The All properties page: Portals across the Organization, no Property in scope.
  if (pathname === '/portals' || pathname.startsWith('/portals/')) return 'portals'
  if (pathname === '/properties' || pathname.startsWith('/properties/import-google'))
    return ''
  // eslint-disable-next-line security/detect-unsafe-regex -- BQC-7.7 (owner: platform): char-class-only pattern, no nested quantifiers; safe-regex star-height false positive
  const m = pathname.match(/\/properties\/[^/]+(?:\/([^/]+))?/)
  if (!m) return 'dashboard'
  if (m[1] === 'portals') return 'portals'
  if (m[1] === 'ratings') return 'ratings'
  if (m[1] === 'google') return 'google'
  if (m[1] === 'guests') return 'guests'
  if (m[1] === 'reviews') return 'reviews'
  if (m[1] === 'setup') return 'setup'
  if (m[1] === 'people') return 'people'
  if (m[1] === 'goals') return 'goals'
  if (m[1] === 'settings') return 'settings'
  return 'dashboard'
}

/** A page under a Property's Portals list: one portal, its review, the look, a group. */
const UNDER_PORTALS_LIST = /^\/properties\/[^/]+\/portals\/[^/]/u

type NavigationProps = Pick<Props, 'properties' | 'removed'>

function useManagerNavigation({ properties, removed }: NavigationProps) {
  const capabilities = useCapabilities()
  const { can } = usePermissions()
  const { isMobile } = useSidebar()
  const selected = useWorkspaceProperty(properties, removed)
  const propertyId = selected?.id ?? null
  const pathname = useRenderedPathname()
  // As the top bar has it: Members is the Team page only of several properties.
  const activeSection = isTeamForAll(
    pathname,
    properties.length,
    can('organization.update'),
  )
    ? 'people'
    : sectionForPathname(pathname)
  const groups = managerGroups(
    propertyId ?? undefined,
    properties,
    activeSection,
    can,
    capabilities,
    isMobile,
  )
  const current = currentRow(groups, activeSection, propertyId)
  return {
    capabilities,
    can,
    selected,
    propertyId,
    pathname,
    activeSection,
    groups,
    current,
  }
}

// Reuse the rail’s destinations and permission checks. The Portal workspace
// and print screens already own their phone action bars and the staff pass
// must stay clear of overlays.
export function ManagerPhoneNav(props: NavigationProps) {
  const { isMobile } = useSidebar()
  return isMobile ? <PhoneDestinations {...props} /> : null
}

/** The bar's own words, where the rail's are too long for a quarter of a phone. */
const PHONE_LABEL: Readonly<Record<string, string>> = {
  guests: 'Voice',
  reviews: 'Inbox',
}

/** One place in the bar: a link, or a button that asks which property first. */
function PhoneDestination({
  item: { key, icon: Icon, label, link, propertyPath },
  properties,
  current,
}: Readonly<{
  item: ManagerDestination
  properties: Props['properties']
  current: boolean
}>) {
  const { linkRef, onAnswer } = useAnsweredFocus(link !== null, current)
  const face = (
    <>
      <Icon aria-hidden="true" className="size-5" />
      {PHONE_LABEL[key] ?? label}
    </>
  )
  if (link)
    return (
      <Button asChild variant="ghost" size="navigation">
        <NavLink {...link} ref={linkRef} current={current}>
          {face}
        </NavLink>
      </Button>
    )
  if (!propertyPath) return null
  return (
    <PropertyDestination
      properties={properties}
      propertyPath={propertyPath}
      onAnswer={onAnswer}
    >
      <Button variant="ghost" size="navigation">
        {face}
      </Button>
    </PropertyDestination>
  )
}

function PhoneDestinations(props: NavigationProps) {
  const { groups, propertyId, activeSection, pathname, current } =
    useManagerNavigation(props)
  const { toggleSidebar, openMobile } = useSidebar()
  if (
    (!propertyId && props.properties.length === 0) ||
    UNDER_PORTALS_LIST.test(pathname) ||
    pathname === '/my-code' ||
    pathname === '/my' ||
    pathname.includes('/import-google')
  )
    return null
  const primary = groups[0]?.items ?? []
  const other = !primary.some((item) => item.key === rowOfSection(activeSection))
  return (
    <nav
      aria-label="Quick navigation"
      className="sticky bottom-0 z-20 grid shrink-0 grid-cols-4 border-t bg-card pb-[env(safe-area-inset-bottom)] md:hidden"
    >
      {primary.map((item) => (
        <PhoneDestination
          key={item.key}
          item={item}
          properties={props.properties}
          current={item.key === current}
        />
      ))}
      <Button
        variant="ghost"
        size="navigation"
        onClick={toggleSidebar}
        aria-haspopup="dialog"
        aria-expanded={openMobile}
        data-selected={other}
      >
        <Menu aria-hidden="true" className="size-5" />
        More
      </Button>
    </nav>
  )
}

export function ManagerSidebar({
  account,
  properties,
  removed,
  organizationName,
  hasPersonalPortal = false,
  getLastVisitCount,
}: Props) {
  const {
    capabilities,
    can,
    selected,
    propertyId,
    pathname,
    activeSection,
    groups,
    current,
  } = useManagerNavigation({ properties, removed })
  const setup = can('property.read')
    ? {
        key: 'setup',
        label: 'Setup & guides',
        icon: BookOpen,
        link: propertyId
          ? { to: '/properties/$propertyId/setup', params: { propertyId } }
          : { to: '/setup' },
      }
    : null
  const navigate = useNavigate()
  const selectInboxScope = useInboxScopeNavigation()
  const isInboxSection = activeSection === 'inbox' || activeSection === 'reviews'
  const allPropertiesPath = organisationViewFor(activeSection)
  const isAllProperties =
    isOrganisationView(pathname, propertyId) ||
    (!propertyId && (pathname.startsWith('/settings') || isPersonalPage(pathname)))

  // Inside the Inbox, switching property keeps you in the Inbox; the rail offers All properties.
  function handlePropertySwitch(newPropertyId: string) {
    if (activeSection === 'setup') {
      navigate({
        to: '/properties/$propertyId/setup',
        params: { propertyId: newPropertyId },
      })
      return
    }
    if (isInboxSection) {
      selectInboxScope(newPropertyId)
      return
    }

    navigate({
      to: '/properties/$propertyId',
      params: { propertyId: newPropertyId },
    })
  }

  // The Inbox goes through its scope hook so queue and filters survive the move.
  function handleSelectAllProperties() {
    // Already over the whole Organization: keep the open page's own state.
    if (isOrganisationView(pathname, propertyId)) return
    if (isInboxSection) {
      selectInboxScope(null)
      return
    }
    void navigate({ to: allPropertiesPath })
  }

  return (
    <Sidebar>
      {/* BQC-6.8: the nav landmark keeps the links inside a landmark for axe's region rule. */}
      <nav aria-label="Primary navigation" className="flex h-full w-full flex-col">
        <SidebarHeader>
          <div className="flex items-center group-data-[collapsible=icon]:flex-col">
            <div className="min-w-0 flex-1 group-data-[collapsible=icon]:w-full">
              <ManagerPropertySwitcher
                properties={properties}
                activeProperty={selected}
                organizationName={organizationName}
                isAllProperties={isAllProperties}
                allPropertiesIsListed={allPropertiesPath !== '/properties'}
                onSwitch={handlePropertySwitch}
                onSelectAllProperties={handleSelectAllProperties}
              />
            </div>
            <WorkspaceSearch
              properties={properties}
              destinations={[
                ...groups.flatMap((group) => group.items),
                ...(setup ? [setup] : []),
              ]}
            />
          </div>
        </SidebarHeader>
        <SidebarContent>
          <ManagerNavItems
            groups={groups}
            properties={properties}
            current={current}
            getLastVisitCount={getLastVisitCount}
          />
        </SidebarContent>

        <SidebarFooter>
          <SidebarMenu>
            {setup && (
              <SidebarMenuItem>
                <SidebarMenuButton
                  asChild
                  isActive={activeSection === 'setup'}
                  tooltip={setup.label}
                >
                  <NavLink {...setup.link} current={activeSection === 'setup'}>
                    <BookOpen />
                    <span>{setup.label}</span>
                  </NavLink>
                </SidebarMenuButton>
              </SidebarMenuItem>
            )}
            {hasPersonalPortal && capabilities.has('staff.accounts') && (
              <SidebarMenuItem>
                <SidebarMenuButton
                  asChild
                  isActive={pathname === '/my-code'}
                  tooltip="My code"
                >
                  <NavLink to="/my-code" current={pathname === '/my-code'}>
                    <QrCode />
                    <span>My code</span>
                  </NavLink>
                </SidebarMenuButton>
              </SidebarMenuItem>
            )}
          </SidebarMenu>
          {account}
        </SidebarFooter>

        <SidebarRail />
      </nav>
    </Sidebar>
  )
}
