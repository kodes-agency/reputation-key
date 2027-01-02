// Storybook stories for SettingsSidebar — the ONLY sidebar that gates its own
// items off usePermissions(). `organization.update`, `member.list`,
// `ai.manage` and `integration.manage` each conditionally render a nav
// entry, so the visible nav changes with the signed-in role:
//   - AccountAdmin (owner): all beta items render.
//   - PropertyManager (admin): Members (read-only) and the account entries
//     render; Organization settings, Google connection administration and the
//     AI overview (AI consent is the AccountAdmin's) are AccountAdmin-only.
//   - Staff (member): only Profile, Security, Preferences, Notifications — the
//     four always-on entries.
// `isManager = hasRole(role, 'PropertyManager')` also flips the "Back to app"
// link target (/properties for manager+, / for staff).
//
// Each story nests an inner authed memory router carrying that role's context,
// so usePermissions() — which reads useRouteContext({ from: '/_authenticated' })
// — resolves to the intended role. The global RouterDecorator still wraps
// outermost; the withRole router's context wins for the subtree.
import type { Meta, StoryObj } from '@storybook/react'
import { expect, within } from 'storybook/test'
import { withRole, withPermissions } from '../../../.storybook/AuthedRouterDecorator'
import { SidebarStoryProvider } from '../../../.storybook/SidebarStoryProvider'
import { SectionNavLayout } from '#/components/ui/section-nav-layout'
import { PAGE_GUTTER, PageShell } from './page-shell'
import { SettingsSidebar } from './settings-sidebar'
import { WorkspaceSettingsNav } from './workspace-settings-nav'

const meta: Meta<typeof SettingsSidebar> = {
  title: 'Layout/SettingsSidebar',
  component: SettingsSidebar,
  tags: ['autodocs'],
  parameters: { layout: 'fullscreen' },
  decorators: [
    (Story) => (
      <SidebarStoryProvider style={{ minHeight: '100vh' }}>
        <Story />
      </SidebarStoryProvider>
    ),
  ],
}
export default meta
type Story = StoryObj<typeof SettingsSidebar>

function WorkspaceMenu({ propertyCount }: { propertyCount: number }) {
  return (
    <main className={`min-w-0 flex-1 ${PAGE_GUTTER}`}>
      <PageShell tier="dashboard">
        <SectionNavLayout frame="inline">
          <WorkspaceSettingsNav property={undefined} propertyCount={propertyCount} />
        </SectionNavLayout>
      </PageShell>
    </main>
  )
}

const workspaceAccounts = (propertyCount: number, label: string): Story => ({
  decorators: [withRole('AccountAdmin')],
  render: () => <WorkspaceMenu propertyCount={propertyCount} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(await canvas.findByRole('link', { name: label })).toHaveAttribute(
      'href',
      '/settings/members',
    )
  },
})

export const WorkspaceWithoutProperties = workspaceAccounts(0, 'Members')
export const WorkspaceWithOneProperty = workspaceAccounts(1, 'Members')
export const WorkspaceWithSeveralProperties = workspaceAccounts(2, 'Team, all properties')

export const ListWithoutProperty: Story = {
  decorators: [withRole('AccountAdmin')],
  parameters: { viewport: { defaultViewport: 'mobileStaff' } },
  render: () => (
    <main className={PAGE_GUTTER}>
      <WorkspaceSettingsNav list property={undefined} propertyCount={2} />
    </main>
  ),
  play: async ({ canvasElement }) => {
    const nav = await within(canvasElement).findByRole('navigation', {
      name: 'Settings navigation',
    })
    expect(
      Array.from(
        nav.querySelectorAll('[data-slot="section-nav-heading"]'),
        (heading) => heading.textContent,
      ),
    ).toEqual(['Only you', 'All properties'])
  },
}

export const WorkspaceWithoutMemberAccess: Story = {
  decorators: [withPermissions(['organization.update'])],
  render: () => <WorkspaceMenu propertyCount={1} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(await canvas.findByRole('link', { name: 'Organization' })).toBeVisible()
    expect(
      canvas.queryByRole('link', { name: /Members|Team, all properties/ }),
    ).toBeNull()
  },
}

/** The four entries every role gets, waiting for the sidebar to render. */
async function expectAlwaysOnEntries(canvasElement: HTMLElement) {
  const canvas = within(canvasElement)
  expect(await canvas.findByText(/^profile$/i)).toBeInTheDocument()
  for (const entry of [/^security$/i, /^preferences$/i, /^notifications$/i]) {
    expect(canvas.getByText(entry)).toBeInTheDocument()
  }
}

/** Members come with managing; Recognition stays out of this beta. */
function expectManagerEntries(canvasElement: HTMLElement) {
  const canvas = within(canvasElement)
  expect(canvas.getByText(/^members$/i)).toBeInTheDocument()
  expect(canvas.queryByText(/^recognition$/i)).toBeNull()
}

// Owner role → every gated beta item (Organization, Members,
// Google accounts) renders alongside the four always-on entries.
export const AsAccountAdmin: Story = {
  decorators: [withRole('AccountAdmin')],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expectAlwaysOnEntries(canvasElement)
    expect(canvas.getByRole('link', { name: /^organization$/i })).toBeInTheDocument()
    expectManagerEntries(canvasElement)
    // AI consent is an AccountAdmin's, so the overview that manages it is theirs too.
    expect(canvas.getByText(/^ai overview$/i)).toBeInTheDocument()
    expect(canvas.getByRole('link', { name: /^Google accounts$/i })).toHaveAttribute(
      'href',
      '/settings/integrations',
    )
    // Scope is labelled: account pages under You, shared pages under Organization.
    expect(canvas.getByText(/^you$/i)).toBeInTheDocument()
    expect(canvas.getAllByText(/^organization$/i)).toHaveLength(2)
  },
}

// PropertyManager lists Members, but edits neither the Organization (ADR 0033,
// amended 2026-10) nor the Google connection, and does not decide AI: all
// three are AccountAdmin-only. "Back to app" → /properties.
export const AsPropertyManager: Story = {
  decorators: [withRole('PropertyManager')],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expectAlwaysOnEntries(canvasElement)
    expectManagerEntries(canvasElement)
    expect(canvas.queryByRole('link', { name: /^organization$/i })).toBeNull()
    expect(canvas.queryByText(/^Google accounts$/i)).toBeNull()
    expect(canvas.queryByText(/^ai overview$/i)).toBeNull()
  },
}

// restricted reader lacks organization.update / member.list / ai.manage / integration.manage,
// so the gated entries are absent. Only Profile, Security,
// Preferences, Notifications render. "Back to app" → /.
export const AsReader: Story = {
  decorators: [withPermissions(['identity.profile.update'])],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expectAlwaysOnEntries(canvasElement)
    // Gated entries must NOT render for restricted reader.
    for (const gated of [
      /^organization$/i,
      /^members$/i,
      /^recognition$/i,
      /^ai overview$/i,
      /^Google accounts$/i,
    ]) {
      expect(canvas.queryByText(gated)).toBeNull()
    }
  },
}

// One collapse mode for the whole app: the icon rail. The shell shares a single
// open state between this sidebar and ManagerSidebar, so collapsing the app
// sidebar on any page and opening Settings must leave a rail with the section
// links and 'Back to app' reachable, not a sidebar slid off-screen. A class pin:
// Tailwind is not compiled in this runner, so the rail's width is the browser's.
export const CollapsedToIconRail: Story = {
  decorators: [
    withRole('AccountAdmin'),
    // The nearest provider wins: this one holds the sidebar collapsed.
    (Story) => (
      <SidebarStoryProvider initiallyOpen={false} style={{ minHeight: '100vh' }}>
        <Story />
      </SidebarStoryProvider>
    ),
  ],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const sidebar = canvasElement.querySelector('[data-slot="sidebar"]')
    expect(sidebar).toHaveAttribute('data-state', 'collapsed')
    expect(sidebar).toHaveAttribute('data-collapsible', 'icon')
    expect(
      await canvas.findByRole('link', { name: /^back to app$/i }),
    ).toBeInTheDocument()
    expect(canvas.getByRole('link', { name: /^profile$/i })).toBeInTheDocument()
    expect(canvas.getByRole('link', { name: /^members$/i })).toBeInTheDocument()
  },
}
