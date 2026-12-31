// Sidebar nav row markup used by ManagerNavItems.
//
// Two row shapes: a live row that links, and an inert row that keeps icon and
// label but cannot be clicked. A row goes inert when the destination's capability
// gate (`gateControlledRoute`) would answer with the unavailable page. Disabling
// here is a UI affordance, not a security boundary: the route gate and every
// server function still authorize independently (ADR 0049).
import type { ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'
import { SidebarMenuButton, SidebarMenuItem } from '#/components/ui/sidebar'
import { NavLink } from '#/components/ui/nav-link'

/** Destination of a live row: path plus whichever of params/search it needs. */
export type NavLinkTarget = Readonly<{
  to: string
  params?: Readonly<Record<string, string>>
  search?: true | Readonly<Record<string, string>>
}>

export function InertNavItem({
  icon: Icon,
  label,
  tooltip,
}: Readonly<{ icon: LucideIcon; label: string; tooltip: string }>) {
  return (
    <SidebarMenuItem>
      <SidebarMenuButton disabled tooltip={tooltip}>
        <Icon />
        <span>{label}</span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  )
}

export function LinkNavItem({
  icon: Icon,
  label,
  isActive,
  link,
  badge,
}: Readonly<{
  icon: LucideIcon
  label: string
  isActive: boolean
  link: NavLinkTarget
  /** Optional trailing slot (counts, alerts); omitted renders nothing. */
  badge?: ReactNode
}>) {
  return (
    <SidebarMenuItem>
      <SidebarMenuButton asChild isActive={isActive} tooltip={label}>
        <NavLink {...link} current={isActive}>
          <Icon />
          <span>{label}</span>
        </NavLink>
      </SidebarMenuButton>
      {badge}
    </SidebarMenuItem>
  )
}
