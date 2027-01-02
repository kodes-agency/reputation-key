import {
  ChartNoAxesColumn,
  House,
  Inbox,
  Link2,
  MessagesSquare,
  Settings,
  Star,
  Target,
  Users,
  type LucideIcon,
} from 'lucide-react'
import {
  SidebarMenu,
  SidebarMenuBadge,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
} from '#/components/ui/sidebar'
import { InboxVisitBadge } from '#/contexts/reputation/inbox/ui/page/inbox-visit-badge'
import type { getLastVisitCountFn } from '#/contexts/reputation/server/inbox'
import type { Capabilities } from '#/shared/hooks/useCapabilities'
import { InertNavItem, LinkNavItem, type NavLinkTarget } from './nav-items-shared'
import type { Capability } from '#/shared/auth/beta-capabilities'
import { REFUSAL_COPY } from '#/shared/auth/capability-refusal-category'
import type { Permission } from '#/shared/domain/permissions'
import { NAV_LABEL } from './nav-labels'

export type ManagerDestination = Readonly<{
  key: string
  label: string
  icon: LucideIcon
  link: NavLinkTarget | null
  tooltip?: string
}>

type Group = Readonly<{ heading?: string; items: readonly ManagerDestination[] }>

function canOpenPropertyTeam(
  can: (permission: Permission) => boolean,
  has: Capabilities['has'],
): boolean {
  return can('member.list') || (can('staff.read') && has('staff.accounts'))
}

// The sidebar and page finder share the same targets, including their access checks.
// A missing property leaves its rows visible in the rail but out of search.
export function managerGroups(
  propertyId: string | undefined,
  propertyCount: number,
  activeSection: string,
  can: (permission: Permission) => boolean,
  { has, refusal }: Pick<Capabilities, 'has' | 'refusal'>,
  phone = false,
): readonly Group[] {
  const local = (to: string) => (propertyId ? { to, params: { propertyId } } : null)
  function page(
    key: string,
    label: string,
    icon: LucideIcon,
    link: NavLinkTarget | null,
    gate?: Capability,
  ): ManagerDestination {
    if (gate && !has(gate))
      return {
        key,
        label,
        icon,
        link: null,
        tooltip: REFUSAL_COPY[refusal(gate) ?? 'not_in_beta'].tooltip,
      }
    return { key, label, icon, link }
  }
  // Reselecting the current Inbox keeps the open item, queue, filters and
  // Customer voice finding. A move from another page starts with its own scope.
  const inbox: NavLinkTarget =
    activeSection === 'inbox' || !propertyId
      ? { to: '/inbox', ...(activeSection === 'inbox' && { search: true }) }
      : {
          to: '/properties/$propertyId/reviews',
          params: { propertyId },
          ...(activeSection === 'reviews' && { search: true }),
        }
  const team = propertyId
    ? canOpenPropertyTeam(can, has)
      ? local('/properties/$propertyId/people')
      : null
    : propertyCount > 1 && can('member.list') && can('organization.update')
      ? { to: '/settings/members' }
      : null
  return [
    {
      items: [
        page('dashboard', NAV_LABEL.overview, House, local('/properties/$propertyId')),
        page(
          'guests',
          NAV_LABEL.guests,
          MessagesSquare,
          local('/properties/$propertyId/guests'),
        ),
        page('reviews', NAV_LABEL.reviews, Inbox, inbox),
      ],
    },
    {
      heading: 'Performance',
      items: [
        page(
          'ratings',
          NAV_LABEL.ratings,
          Star,
          local('/properties/$propertyId/ratings'),
        ),
        page(
          'google',
          NAV_LABEL.google,
          ChartNoAxesColumn,
          local('/properties/$propertyId/google'),
        ),
        page(
          'goals',
          NAV_LABEL.goals,
          Target,
          local('/properties/$propertyId/goals'),
          'goal.use',
        ),
      ],
    },
    {
      heading: 'Management',
      items: [
        page('people', NAV_LABEL.staff, Users, team),
        page(
          'portals',
          NAV_LABEL.portals,
          Link2,
          local('/properties/$propertyId/portals') ?? { to: '/portals' },
          'portal.read',
        ),
        page(
          'settings',
          NAV_LABEL.settings,
          Settings,
          // A phone opens the list of settings; a computer has the menu beside a page.
          phone
            ? { to: '/settings' }
            : (local('/properties/$propertyId/settings/profile') ?? {
                to: '/settings/profile',
              }),
        ),
      ],
    },
  ]
}

export function ManagerNavItems({
  groups,
  activeSection,
  getLastVisitCount,
}: Readonly<{
  groups: readonly Group[]
  activeSection: string
  getLastVisitCount: typeof getLastVisitCountFn
}>) {
  const active = activeSection === 'inbox' ? 'reviews' : activeSection
  return groups.map(({ heading, items }) => (
    <SidebarGroup key={heading ?? 'daily'}>
      {heading && <SidebarGroupLabel>{heading}</SidebarGroupLabel>}
      <SidebarGroupContent>
        <SidebarMenu>
          {items.map(({ key, icon, label, link, tooltip }) =>
            link ? (
              <LinkNavItem
                key={key}
                icon={icon}
                label={label}
                link={link}
                isActive={active === key}
                badge={
                  key === 'reviews' && (
                    <SidebarMenuBadge>
                      <InboxVisitBadge getLastVisitCount={getLastVisitCount} />
                    </SidebarMenuBadge>
                  )
                }
              />
            ) : (
              <InertNavItem
                key={key}
                icon={icon}
                label={label}
                tooltip={tooltip ?? 'Choose a property'}
              />
            ),
          )}
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  ))
}
