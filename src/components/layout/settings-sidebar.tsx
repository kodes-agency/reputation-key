import {
  User,
  Users,
  Shield,
  Palette,
  Building2,
  ArrowLeft,
  Bell,
  Plug,
  BrainCircuit,
  MessagesSquare,
} from 'lucide-react'
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
} from '#/components/ui/sidebar'
import { NavLink } from '#/components/ui/nav-link'
import { useCapabilities } from '#/shared/hooks/useCapabilities'
import { usePermissions } from '#/shared/hooks/usePermissions'
import { hasRole } from '#/shared/domain/roles'
import { useRenderedPathname } from './rendered-location'
import { appLocationStore, useAppLocationOwner } from './shell-continuity'

type NavItem = Readonly<{
  key: string
  label: string
  icon: typeof User
  href: string
}>

// The Settings page ON SCREEN (`rendered-location`).
function useActiveSettingsSection(): string {
  const pathname = useRenderedPathname()
  return pathname.match(/\/settings\/([^/]+)/)?.[1] ?? 'profile'
}

function useAccountSettingsGroups() {
  const { has } = useCapabilities()
  const { can } = usePermissions()
  // Two labelled scopes: "You" is the signed-in account (notification rows
  // included), "Organization" is shared by every member.
  const groups: ReadonlyArray<
    Readonly<{ label: string; items: ReadonlyArray<NavItem> }>
  > = [
    {
      label: 'You',
      items: [
        { key: 'profile', label: 'Profile', icon: User, href: '/settings/profile' },
        { key: 'security', label: 'Security', icon: Shield, href: '/settings/security' },
        {
          key: 'preferences',
          label: 'Preferences',
          icon: Palette,
          href: '/settings/preferences',
        },
        {
          key: 'notifications',
          label: 'Notifications',
          icon: Bell,
          href: '/settings/notifications',
        },
      ],
    },
    {
      label: 'Organization',
      items: [
        ...(can('organization.update')
          ? [
              {
                key: 'organization',
                label: 'Organization',
                icon: Building2,
                href: '/settings/organization',
              },
            ]
          : []),
        ...(can('member.list')
          ? [{ key: 'members', label: 'Members', icon: Users, href: '/settings/members' }]
          : []),
        ...(can('integration.manage')
          ? [
              {
                key: 'integrations',
                label: 'Google accounts',
                icon: Plug,
                href: '/settings/integrations',
              },
            ]
          : []),
        ...(can('reply_library.manage') && has('property.publish_reply')
          ? [
              {
                key: 'reply-voice',
                label: 'Reply voice',
                icon: MessagesSquare,
                href: '/settings/reply-voice',
              },
            ]
          : []),
        ...(can('ai.manage')
          ? [
              {
                key: 'ai',
                label: 'AI overview',
                icon: BrainCircuit,
                href: '/settings/ai',
              },
            ]
          : []),
      ],
    },
  ]

  return groups
}

// The same account destinations appear in Settings, the account menu and search.
export function useWorkspaceAccounts(propertyCount: number) {
  const { can } = usePermissions()
  const groups = useAccountSettingsGroups()
  return groups.flatMap(({ label, items }) => {
    const personal = label === 'You'
    return items
      .filter(
        (item) => personal || can('organization.update') || item.key === 'reply-voice',
      )
      .map((item) => ({
        key: item.href,
        group: personal ? 'Only you' : 'All properties',
        to: item.href,
        icon: item.icon,
        label:
          item.key === 'members' && propertyCount > 1
            ? 'Team, all properties'
            : item.key === 'notifications'
              ? 'My notifications'
              : item.key === 'integrations'
                ? 'Google accounts'
                : item.label,
      }))
  })
}

export function SettingsSidebar() {
  const activeSection = useActiveSettingsSection()
  const { role } = usePermissions()
  const isManager = hasRole(role, 'PropertyManager')
  const owner = useAppLocationOwner()
  // Back to the last app page in this tab; with none, the Properties list for a manager, else Home.
  const back = appLocationStore.get(owner)

  const groups = useAccountSettingsGroups()

  return (
    <Sidebar className="border-r">
      {/* BQC-6.8: nav landmark for the settings navigation (see manager-sidebar). */}
      <nav aria-label="Settings navigation" className="flex h-full w-full flex-col">
        <SidebarHeader>
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton asChild tooltip="Back to app">
                <NavLink
                  to={back?.pathname ?? (isManager ? '/properties' : '/')}
                  search={back?.search}
                  current={false}
                >
                  <ArrowLeft />
                  <span>Back to app</span>
                </NavLink>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarHeader>
        <SidebarContent>
          {groups
            .filter((group) => group.items.length > 0)
            .map((group) => (
              <SidebarGroup key={group.label}>
                <SidebarGroupLabel>{group.label}</SidebarGroupLabel>
                <SidebarGroupContent>
                  <SidebarMenu>
                    {group.items.map((item) => (
                      <SidebarMenuItem key={item.key}>
                        <SidebarMenuButton
                          asChild
                          isActive={activeSection === item.key}
                          tooltip={item.label}
                        >
                          <NavLink to={item.href} current={activeSection === item.key}>
                            <item.icon />
                            <span>{item.label}</span>
                          </NavLink>
                        </SidebarMenuButton>
                      </SidebarMenuItem>
                    ))}
                  </SidebarMenu>
                </SidebarGroupContent>
              </SidebarGroup>
            ))}
        </SidebarContent>
        <SidebarRail />
      </nav>
    </Sidebar>
  )
}
