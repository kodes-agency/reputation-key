import {
  StaffManagerStory,
  staffStoryResults,
} from '../../../../../../.storybook/staff-manager-fixtures'
import { indexOverviewResults } from '#/components/features/portal/portal-overview/portal-overview-results'
import { usePortalSectionFolds } from '#/components/features/portal/portal-overview/use-portal-section-folds'
import type { Meta, StoryObj } from '@storybook/react'
import { expect, fn, screen, userEvent, within } from 'storybook/test'
import { StaffAccountsList, StaffAddAction } from './staff-accounts-list'
import { StaffRemoveDialog } from './staff-member-actions'
import { PortalGroupMenu } from '#/components/features/portal/portal-group/portal-group-menu'
import { PortalListHeader } from '#/components/features/portal/portal-overview/portal-list-header-actions'
import { PortalAllPropertiesTable } from '#/components/features/portal/portal-overview/portal-all-properties-table'
import { buildAllPropertiesOverview } from '#/components/features/portal/portal-overview/portal-all-properties-view'
import { PortalOverviewTable } from '#/components/features/portal/portal-overview/portal-overview-table'
import {
  buildPortalOverview,
  countPortals,
} from '#/components/features/portal/portal-overview/portal-overview-view'
import { AddAction } from '#/components/ui/add-action'
import {
  overviewGroup,
  overviewRow,
} from '#/components/features/portal/portal-overview/portal-overview-fixtures'
import { action } from '#/components/features/portal/portal-list-page-stories-data'
import type { PortalArchiveMutations } from '#/components/features/portal/portal-overview/portal-archive-dialog'
import { AuthedRouterDecorator } from '../../../../../../.storybook/AuthedRouterDecorator'
import { PageGutterDecorator } from '../../../../../../.storybook/PageGutterDecorator'
import { textBox } from '../../../../../../.storybook/text-box'
const members = ['Ana Jones', 'Bob Smith', 'Li May', 'Zoe Park'].map(
  (displayName, i) => ({
    displayName,
    email: `${displayName.toLowerCase().replace(' ', '.')}@harbor.example`,
    participationId: `person-${i}`,
    portalId: `portal-${i}`,
    operationId: null,
    access: i === 3 ? ('invited' as const) : ('active' as const),
    step: null,
    code: null,
    endsSignIn: i === 0,
  }),
)
const group = overviewGroup('reception', 'Reception')
const mutation: PortalArchiveMutations['archiveMutation'] = action()
function Scene({
  scene,
  width = 1440,
}: Readonly<{
  scene: 'group' | 'other' | 'staff' | 'remove' | 'all properties' | 'page head'
  width?: number
}>) {
  const { folded, toggleSection, toggleGroup } = usePortalSectionFolds()
  const rows = members.map((member) =>
    overviewRow(member.portalId, {
      kind: 'personal',
      name: member.displayName,
      group: scene === 'other' ? null : group,
    }),
  )
  const portals = [overviewRow('place', { name: 'Front desk card', group }), ...rows]
  const overview = buildPortalOverview(portals, {}, [], 99, undefined, [], folded)
  const results = {
    status: 'ready',
    index: indexOverviewResults(staffStoryResults()),
  } as const
  return (
    <StaffManagerStory members={members}>
      <div style={{ width, maxWidth: '100%' }}>
        {scene === 'remove' ? (
          <StaffRemoveDialog
            member={members[0]!}
            open
            onOpenChange={fn()}
            onConfirm={async () => undefined}
          />
        ) : scene === 'staff' ? (
          <>
            <StaffAddAction />
            <StaffAccountsList />
          </>
        ) : scene === 'page head' ? (
          <PortalListHeader
            propertyId="prop-1"
            propertyName="Harbor Hotel"
            counts={countPortals(portals)}
            canCreate
            onNewGroup={fn()}
            addStaffButton={<StaffAddAction variant="outline" />}
            newPortalButton={<AddAction onClick={fn()}>New portal</AddAction>}
          />
        ) : scene === 'all properties' ? (
          <PortalAllPropertiesTable
            foldedGroups={folded}
            onToggleGroup={toggleGroup}
            properties={
              buildAllPropertiesOverview(
                portals,
                [{ id: 'prop-1', name: 'Harbor Hotel' }],
                {},
                [],
              ).properties
            }
            results={results}
            collapsed={[]}
            onToggleProperty={fn()}
            archiveMutation={mutation}
            restoreMutation={action()}
          />
        ) : (
          <PortalOverviewTable
            folded={folded}
            onToggleSection={toggleSection}
            sections={overview.sections}
            propertyId="prop-1"
            propertyName="Harbor Hotel"
            results={results}
            groupActions={(shown) => (
              <PortalGroupMenu
                group={shown}
                propertyId="prop-1"
                where="overview"
                renameMutation={action()}
                archiveGroupMutation={action()}
              />
            )}
            archiveMutation={mutation}
            restoreMutation={action()}
          />
        )}
      </div>
    </StaffManagerStory>
  )
}
const meta = {
  title: 'Staff/Manager',
  component: Scene,
  args: { scene: 'group', width: 1440 },
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof Scene>
export default meta
type Story = StoryObj<typeof meta>
export const GroupFolded: Story = {
  play: async ({ canvasElement }) => {
    const ui = within(canvasElement)
    expect(ui.queryByRole('button', { name: 'Ana Jones' })).toBeNull()
    expect(ui.getByText(/1 portal · 4 people/)).toBeVisible()
  },
}
export const GroupOpen: Story = {
  play: async ({ canvasElement }) => {
    const ui = within(canvasElement)
    await userEvent.click(ui.getByRole('button', { name: /Portals in Reception/i }))
    await expect(ui.getByRole('button', { name: 'Ana Jones' })).toBeVisible()
    expect(ui.getByText('Invited, not signed in yet')).toBeVisible()
  },
}
export const OtherStaff: Story = {
  args: { scene: 'other' },
  play: async ({ canvasElement }) => {
    const ui = within(canvasElement)
    expect(ui.getByText('Other staff')).toBeVisible()
    // The page's own head adds staff; a second button here would say the same.
    expect(ui.queryByRole('button', { name: /^Add staff/ })).toBeNull()
  },
}
export const GroupMenuAddsStaff: Story = {
  play: async ({ canvasElement }) => {
    const ui = within(canvasElement)
    await userEvent.click(
      ui.getByRole('button', { name: 'More actions for group Reception' }),
    )
    const menu = within(await screen.findByRole('menu'))
    await expect(menu.getByRole('menuitem', { name: 'Add staff…' })).toBeVisible()
  },
}

const overlap = (a: DOMRect, b: DOMRect) =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom

/** On a card the head's one control has room of its own beside who is in the group. */
function headControlStandsClear(name: string): NonNullable<Story['play']> {
  return async ({ canvasElement }) => {
    const ui = within(canvasElement)
    const control = ui.getByRole('button', { name })
    await expect(control).toBeVisible()
    const box = control.getBoundingClientRect()
    await expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44)

    const head = control.closest('tr')!
    const row = head.getBoundingClientRect()
    await expect(Math.max(row.right - box.right, box.top - row.top)).toBeLessThan(16)
    const people = [
      ...[...head.querySelectorAll('[data-slot="owner-disc"]')].map((disc) =>
        disc.getBoundingClientRect(),
      ),
      textBox(within(head).getByText('+1')),
      textBox(within(head).getByText(/4 people/)),
    ]
    await expect(people).toHaveLength(5)
    await expect(people.filter((person) => overlap(box, person))).toEqual([])
    const right = Math.max(...people.map((person) => person.right))
    await expect(right).toBeLessThanOrEqual(box.left)
  }
}
const narrow = { viewport: { defaultViewport: 'mobileNarrow' } }
const phone = { viewport: { defaultViewport: 'mobileStaff' } }
export const GroupMenuStandsClear320: Story = {
  decorators: [PageGutterDecorator],
  parameters: narrow,
  play: headControlStandsClear('More actions for group Reception'),
}
export const GroupMenuStandsClear390: Story = {
  ...GroupMenuStandsClear320,
  parameters: phone,
}
export const AddStaffStandsClear320: Story = {
  args: { scene: 'all properties' },
  decorators: [PageGutterDecorator],
  parameters: narrow,
  play: headControlStandsClear('Add staff to Reception'),
}
export const AddStaffStandsClear390: Story = {
  ...AddStaffStandsClear320,
  parameters: phone,
}
/** All three controls of the Portals page's head stay in view on the narrowest phone. */
export const PortalsPageHead320: Story = {
  args: { scene: 'page head' },
  decorators: [AuthedRouterDecorator, PageGutterDecorator],
  parameters: narrow,
  play: async ({ canvasElement }) => {
    const ui = within(canvasElement)
    for (const name of ['More actions for portals', 'Add staff', 'New portal']) {
      const control = ui.getByRole('button', { name })
      await expect(control).toBeVisible()
      const box = control.getBoundingClientRect()
      await expect(box.left).toBeGreaterThanOrEqual(0)
      await expect(box.right).toBeLessThanOrEqual(window.innerWidth)
    }
  },
}
export const StaffPage: Story = {
  args: { scene: 'staff' },
  play: async ({ canvasElement }) => {
    const ui = within(canvasElement)
    expect(ui.getByText('Ana Jones')).toBeVisible()
    expect(
      ui.getByRole('switch', {
        name: 'Show staff at this property each other’s scan counts',
      }),
    ).not.toBeChecked()
  },
}
/** The card of one person, once this month's figures have arrived. */
async function loadedStaffCard(canvasElement: HTMLElement, name: string) {
  const person = within(canvasElement).getByRole('button', { name })
  const card = person.closest<HTMLElement>('[data-slot=data-table-card]')!
  const scans = (await within(card).findByText('47')).closest('td')!
  const ratings = within(card).getByText('12').closest('td')!
  return { person, card, scans, ratings }
}
/** The two figures of a card share a line, and neither runs into the other. */
function figuresShareALine(scans: HTMLElement, ratings: HTMLElement) {
  const [left, right] = [textBox(scans), textBox(ratings)]
  expect(scans.getBoundingClientRect().top).toBe(ratings.getBoundingClientRect().top)
  expect(left.right).toBeLessThan(right.left)
}
/** A signed-in person with nothing to report: who it is, two figures and the last scan. */
export const StaffCards390: Story = {
  args: { scene: 'staff' },
  decorators: [PageGutterDecorator],
  parameters: phone,
  play: async ({ canvasElement }) => {
    const ui = await loadedStaffCard(canvasElement, 'Ana Jones')
    const card = ui.card.getBoundingClientRect()
    expect(within(ui.card).getByText('No group')).not.toBeVisible()
    expect(within(ui.card).getByText('Signed in')).not.toBeVisible()
    figuresShareALine(ui.scans, ui.ratings)
    expect(card.height).toBeLessThanOrEqual(168)

    const disc = ui.card.querySelector('[data-slot=owner-disc]')!.getBoundingClientRect()
    const name = ui.person.getBoundingClientRect()
    expect(Math.min(disc.top, name.top) - card.top).toBeLessThanOrEqual(20)
    // The thumb's room around the name takes no space, so it is tried by its edges.
    for (const offset of [-20, 20]) {
      const hit = document.elementFromPoint(
        name.left + name.width / 2,
        name.top + name.height / 2 + offset,
      )
      expect(hit?.closest('button')).toBe(ui.person)
    }
    // Someone who has not joined still says so.
    expect(within(canvasElement).getByText('Invited, not signed in yet')).toBeVisible()
  },
}
export const StaffCards320: Story = {
  ...StaffCards390,
  parameters: narrow,
  play: async ({ canvasElement }) => {
    const ui = await loadedStaffCard(canvasElement, 'Ana Jones')
    figuresShareALine(ui.scans, ui.ratings)
    // The address keeps the width of the card; the figures below do not narrow it.
    const email = textBox(within(ui.card).getByText('ana.jones@harbor.example'))
    expect(email.right).toBeGreaterThan(textBox(ui.ratings).left)
    expect(
      overlap(email, ui.card.querySelector('[role=checkbox]')!.getBoundingClientRect()),
    ).toBe(false)
  },
}
/** The reason a setup stopped wraps inside its card instead of widening it. */
export const StaffProblem320: Story = {
  decorators: [PageGutterDecorator],
  parameters: narrow,
  render: () => (
    <StaffManagerStory
      members={[
        { ...members[0]!, access: 'failed', code: 'guest_wording_missing' },
        { ...members[1]!, code: 'invitation_delivery_failed' },
      ]}
    >
      <StaffAccountsList />
    </StaffManagerStory>
  ),
  play: async ({ canvasElement }) => {
    const ui = await loadedStaffCard(canvasElement, 'Ana Jones')
    const card = ui.card.getBoundingClientRect()
    const reason = within(ui.card).getByText(/Write this property’s customer title/u)
    expect(textBox(reason).right).toBeLessThan(card.right)
  },
}
export const UpdateGuestPages: Story = {
  args: { scene: 'staff' },
  play: async ({ canvasElement }) => {
    const ui = within(canvasElement)
    const page = within(canvasElement.ownerDocument.body)
    await userEvent.click(await ui.findByRole('checkbox', { name: 'Select Ana Jones' }))
    const update = await ui.findByRole('button', { name: 'Update' })
    await expect(update).toBeDisabled()
    await userEvent.click(
      ui.getByRole('combobox', { name: 'Customers see the same page as' }),
    )
    await userEvent.click(await page.findByRole('option', { name: 'Reception' }))
    await userEvent.click(update)
    const confirm = await page.findByRole('alertdialog')
    await expect(confirm).toHaveTextContent('Update customer page?')
    await expect(confirm).toHaveTextContent(
      "Reception's wording, links and look replace theirs and go live now.",
    )
    await expect(confirm).toHaveTextContent('is overwritten')
    await userEvent.click(within(confirm).getByRole('button', { name: 'Update' }))
    await expect(await ui.findByText('1 customer page updated.')).toBeVisible()
  },
}

export const Remove: Story = {
  args: { scene: 'remove' },
  play: async () => {
    const ui = within(await screen.findByRole('alertdialog'))
    expect(ui.getByText('Remove Ana Jones?')).toBeVisible()
    expect(ui.getByText(/Their sign-in ends/)).toBeVisible()
  },
}
export const Narrow320: Story = { ...GroupOpen, args: { width: 320 } }
export const Phone375: Story = { ...GroupOpen, args: { width: 375 } }
export const Tablet768: Story = { ...GroupOpen, args: { width: 768 } }
export const Desktop1440: Story = { ...GroupOpen, args: { width: 1440 } }

export const PersonSheetFromPortal: Story = {
  args: { scene: 'group' },
  play: async ({ canvasElement }) => {
    const ui = within(canvasElement)
    await userEvent.click(ui.getByRole('button', { name: /Portals in Reception/i }))
    await userEvent.click(ui.getByRole('button', { name: 'Ana Jones' }))
    await expect(await screen.findByRole('dialog', { name: 'Ana Jones' })).toBeVisible()
  },
}
