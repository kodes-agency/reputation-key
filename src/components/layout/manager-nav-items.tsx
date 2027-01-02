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
import {
  ChooserNavItem,
  InertNavItem,
  LinkNavItem,
  useAnsweredFocus,
  type NavLinkTarget,
} from './nav-items-shared'
import type { Capability } from '#/shared/auth/beta-capabilities'
import { REFUSAL_COPY } from '#/shared/auth/capability-refusal-category'
import type { Permission } from '#/shared/domain/permissions'
import type { PickerProperty } from '#/components/ui/property-search'
import { NAV_LABEL } from './nav-labels'

export type ManagerDestination = Readonly<{
  key: string
  label: string
  icon: LucideIcon
  link: NavLinkTarget | null
  /** With no link: the path that opens once the person has said which property. */
  propertyPath?: string
  /** With neither: why the row cannot be used, where there is something to say. */
  reason?: string
}>

type Opening = Pick<ManagerDestination, 'link' | 'propertyPath' | 'reason'>

type Group = Readonly<{ heading?: string; items: readonly ManagerDestination[] }>

function canOpenPropertyTeam(
  can: (permission: Permission) => boolean,
  has: Capabilities['has'],
): boolean {
  return can('member.list') || (can('staff.read') && has('staff.accounts'))
}

/** A page of one property: the one in view, the only one, or the one the person names. */
function propertyTarget(
  propertyId: string | undefined,
  properties: readonly { id: string }[],
  to: string,
  can: (permission: Permission) => boolean,
): Opening {
  const id = propertyId ?? (properties.length === 1 ? properties[0]?.id : undefined)
  if (id) return { link: { to, params: { propertyId: id } } }
  if (properties.length > 1) return { link: null, propertyPath: to }
  // Nothing to say to a person who cannot do it.
  return can('property.import_gbp_v2')
    ? { link: null, reason: 'Import a property first' }
    : { link: null }
}

function teamTarget(
  propertyId: string | undefined,
  properties: readonly { id: string }[],
  can: (permission: Permission) => boolean,
  has: Capabilities['has'],
): Opening {
  const isForAll =
    !propertyId &&
    properties.length > 1 &&
    can('member.list') &&
    can('organization.update')
  if (isForAll) return { link: { to: '/settings/members' } }
  if (!canOpenPropertyTeam(can, has))
    return { link: null, reason: 'An Account Admin can open this page' }
  return propertyTarget(propertyId, properties, '/properties/$propertyId/people', can)
}

// The sidebar and page finder share the same targets, including their access checks.
// A destination without a link is a row in the rail (one that asks which property, or
// a disabled one) and is left out of search.
export function managerGroups(
  propertyId: string | undefined,
  properties: readonly { id: string }[],
  activeSection: string,
  can: (permission: Permission) => boolean,
  { has, refusal }: Pick<Capabilities, 'has' | 'refusal'>,
  phone = false,
): readonly Group[] {
  const local = (to: string) => (propertyId ? { to, params: { propertyId } } : null)
  const ofProperty = (to: string) => propertyTarget(propertyId, properties, to, can)
  function page(
    key: string,
    label: string,
    icon: LucideIcon,
    opening: Opening,
    gate?: Capability,
  ): ManagerDestination {
    if (gate && !has(gate))
      return {
        key,
        label,
        icon,
        link: null,
        reason: REFUSAL_COPY[refusal(gate) ?? 'not_in_beta'].tooltip,
      }
    return { key, label, icon, ...opening }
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
  return [
    {
      items: [
        page(
          'dashboard',
          NAV_LABEL.overview,
          House,
          ofProperty('/properties/$propertyId'),
        ),
        page(
          'guests',
          NAV_LABEL.guests,
          MessagesSquare,
          ofProperty('/properties/$propertyId/guests'),
        ),
        page('reviews', NAV_LABEL.reviews, Inbox, { link: inbox }),
      ],
    },
    {
      heading: 'Performance',
      items: [
        page(
          'ratings',
          NAV_LABEL.ratings,
          Star,
          ofProperty('/properties/$propertyId/ratings'),
        ),
        page(
          'google',
          NAV_LABEL.google,
          ChartNoAxesColumn,
          ofProperty('/properties/$propertyId/google'),
        ),
        page(
          'goals',
          NAV_LABEL.goals,
          Target,
          ofProperty('/properties/$propertyId/goals'),
          'goal.use',
        ),
      ],
    },
    {
      heading: 'Management',
      items: [
        page(
          'people',
          NAV_LABEL.staff,
          Users,
          teamTarget(propertyId, properties, can, has),
        ),
        page(
          'portals',
          NAV_LABEL.portals,
          Link2,
          { link: local('/properties/$propertyId/portals') ?? { to: '/portals' } },
          'portal.read',
        ),
        page(
          'settings',
          NAV_LABEL.settings,
          Settings,
          // A phone opens the list of settings; a computer has the menu beside a page.
          {
            link: phone
              ? { to: '/settings' }
              : (local('/properties/$propertyId/settings/profile') ?? {
                  to: '/settings/profile',
                }),
          },
        ),
      ],
    },
  ]
}

/** The key of the row that stands for a section: both Inboxes have one row. */
export const rowOfSection = (section: string) =>
  section === 'inbox' ? 'reviews' : section

/**
 * The row of the page on screen. While no property is in view, a row that opens one
 * (the only property there is) leads to another page, so it is not that row.
 */
export function currentRow(
  groups: readonly Group[],
  section: string,
  propertyId: string | null,
): string | null {
  const key = rowOfSection(section)
  const row = groups.flatMap(({ items }) => items).find((item) => item.key === key)
  if (!row?.link) return null
  return propertyId || !row.link.params?.propertyId ? key : null
}

function ManagerNavItem({
  item: { key, icon, label, link, propertyPath, reason },
  properties,
  current,
  getLastVisitCount,
}: Readonly<{
  item: ManagerDestination
  properties: readonly PickerProperty[]
  current: boolean
  getLastVisitCount: typeof getLastVisitCountFn
}>) {
  const { linkRef, onAnswer } = useAnsweredFocus(link !== null, current)
  if (link)
    return (
      <LinkNavItem
        icon={icon}
        label={label}
        link={link}
        linkRef={linkRef}
        isActive={current}
        badge={
          key === 'reviews' && (
            <SidebarMenuBadge>
              <InboxVisitBadge getLastVisitCount={getLastVisitCount} />
            </SidebarMenuBadge>
          )
        }
      />
    )
  if (propertyPath)
    return (
      <ChooserNavItem
        icon={icon}
        label={label}
        properties={properties}
        propertyPath={propertyPath}
        onAnswer={onAnswer}
      />
    )
  return <InertNavItem icon={icon} label={label} reason={reason} />
}

export function ManagerNavItems({
  groups,
  properties,
  current,
  getLastVisitCount,
}: Readonly<{
  groups: readonly Group[]
  properties: readonly PickerProperty[]
  /** The row of the page on screen (`currentRow`). */
  current: string | null
  getLastVisitCount: typeof getLastVisitCountFn
}>) {
  return groups.map(({ heading, items }) => (
    <SidebarGroup key={heading ?? 'daily'}>
      {heading && <SidebarGroupLabel>{heading}</SidebarGroupLabel>}
      <SidebarGroupContent>
        <SidebarMenu>
          {items.map((item) => (
            <ManagerNavItem
              key={item.key}
              item={item}
              properties={properties}
              current={item.key === current}
              getLastVisitCount={getLastVisitCount}
            />
          ))}
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  ))
}
