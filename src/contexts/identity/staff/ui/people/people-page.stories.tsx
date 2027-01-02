import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react'
import { expect, userEvent, within, fn } from 'storybook/test'
import { Button } from '#/components/ui/button'
import { PeoplePage } from './people-page'
import { teamRoster, TeamManagers } from './team-managers'
import { mockAction } from '../../../../../../.storybook/mocks/mock-action'
import { PageGutterDecorator } from '../../../../../../.storybook/PageGutterDecorator'
import { expectRoleUnderEmail } from '../../../../../../.storybook/play-helpers'
import { textBox, textLines } from '../../../../../../.storybook/text-box'
import {
  StaffManagerStory,
  STAFF_STORY_MEMBERS,
  STAFF_VIEWPORTS,
} from '../../../../../../.storybook/staff-manager-fixtures'
import {
  TeamFeedbackRecipientsStory,
  TeamReviewAlertsStory,
} from '../../../../../../.storybook/team-alerts-fixtures'
function Scene({
  count = 6,
  notJoined = false,
}: Readonly<{ count?: number; notJoined?: boolean }>) {
  const members = STAFF_STORY_MEMBERS.slice(0, count).filter(
    (person) => !notJoined || person.access !== 'active',
  )
  return (
    <StaffManagerStory members={members}>
      <PeoplePage propertyId="prop-1" propertyName="Harbor Hotel" />
    </StaffManagerStory>
  )
}
const meta = {
  title: 'Property/Staff page',
  component: Scene,
  parameters: { layout: 'fullscreen', viewport: { viewports: STAFF_VIEWPORTS } },
  args: { count: 6 },
} satisfies Meta<typeof Scene>
export default meta
type Story = StoryObj<typeof meta>
export const Populated: Story = {
  play: async ({ canvasElement }) => {
    const ui = within(canvasElement)
    await expect(ui.getByRole('heading', { name: 'Team', level: 1 })).toBeVisible()
    const trail = within(ui.getByRole('navigation', { name: 'breadcrumb' }))
    await expect(trail.getByRole('link', { name: 'Harbor Hotel' })).toHaveAttribute(
      'href',
      '/properties/prop-1',
    )
    await expect(trail.getAllByRole('listitem').at(-1)).toHaveTextContent(/^Team$/u)
    await expect(ui.getByRole('heading', { name: 'Staff', level: 2 })).toBeVisible()
    await userEvent.click(ui.getByRole('radio', { name: 'Signed in (4)' }))
    await expect(ui.queryByText('Zoe Park')).toBeNull()
    await expect(ui.getByText('Ana Jones')).toBeVisible()
    await userEvent.click(ui.getByRole('radio', { name: 'Not joined (2)' }))
    await expect(ui.queryByText('Ana Jones')).toBeNull()
    await expect(ui.getByText('Zoe Park')).toBeVisible()
  },
}
export const FifteenPeople: Story = { args: { count: 15 } }
export const NotJoined: Story = { args: { notJoined: true } }
export const Empty: Story = {
  args: { count: 0 },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByText('No staff yet')).toBeVisible()
  },
}
export const Narrow320: Story = {
  globals: { viewport: { value: 'narrow', isRotated: false } },
}

/** The two filters of the staff list, and the row they stand in. */
function staffFilters(canvasElement: HTMLElement) {
  const ui = within(canvasElement)
  const joined = ui.getByRole('radiogroup', { name: 'Show staff' })
  const group = ui.getByRole('combobox', { name: 'Group' })
  const [row, joining, grouping] = [joined.parentElement!, joined, group].map((part) =>
    part.getBoundingClientRect(),
  )
  return { row: row!, joining: joining!, grouping: grouping! }
}
/** A phone gives each filter a line of its own, and Group the whole of it. */
export const Phone375: Story = {
  globals: { viewport: { value: 'phone', isRotated: false } },
  play: async ({ canvasElement }) => {
    const { row, joining, grouping } = staffFilters(canvasElement)
    await expect(grouping.top).toBeGreaterThan(joining.bottom)
    await expect(grouping.width).toBe(row.width)
  },
}
export const Tablet768: Story = {
  globals: { viewport: { value: 'tablet', isRotated: false } },
}
/** On a computer Group stands beside the joining filter, at most 16rem wide. */
export const Desktop1440: Story = {
  globals: { viewport: { value: 'desktop', isRotated: false } },
  play: async ({ canvasElement }) => {
    const { joining, grouping } = staffFilters(canvasElement)
    await expect(grouping.width).toBeLessThanOrEqual(256)
    await expect(grouping.left).toBeGreaterThan(joining.right)
    await expect(Math.abs(grouping.bottom - joining.bottom)).toBeLessThanOrEqual(1)
  },
}

const LONG_GROUP = 'Restaurant, Terrace Bar and Room Service Evening Team'
export const LongNames320: Story = {
  render: () => (
    <StaffManagerStory
      members={[
        {
          ...STAFF_STORY_MEMBERS[0]!,
          displayName: 'Alexandria ' + 'Montgomery '.repeat(8),
          email: 'alexandria.long.address.for.the.property@example.com',
          group: { id: 'evening', name: LONG_GROUP },
        },
      ]}
    >
      <PeoplePage propertyId="prop-1" propertyName="Harbor Hotel" />
    </StaffManagerStory>
  ),
  globals: { viewport: { value: 'narrow', isRotated: false } },
  play: ({ canvasElement }) => {
    const group = within(canvasElement).getByText(LONG_GROUP)
    const card = group.closest('tr')!.getBoundingClientRect()
    expect(textBox(group).right).toBeLessThan(card.right)
  },
}

/** One person is a short card: no totals, no filter and no line that only says all is well. */
export const OnePerson390: Story = {
  render: () => (
    <StaffManagerStory members={[{ ...STAFF_STORY_MEMBERS[0]!, group: null }]}>
      <PeoplePage propertyId="prop-1" propertyName="Harbor Hotel" />
    </StaffManagerStory>
  ),
  decorators: [PageGutterDecorator],
  parameters: { viewport: { defaultViewport: 'mobileStaff' } },
  play: async ({ canvasElement }) => {
    const ui = within(canvasElement)
    const card = ui.getByRole('button', { name: 'Ana Jones' }).closest('tr')!
    // The figures come with the same read as the totals, so the totals had their chance.
    await expect(await within(card).findByText('47')).toBeVisible()
    await expect(ui.queryByText(/scans and .* ratings this month/u)).toBeNull()
    await expect(ui.queryByRole('radiogroup', { name: 'Show staff' })).toBeNull()
    await expect(card.getBoundingClientRect().height).toBeLessThanOrEqual(168)
  },
}
/**
 * The joining filter leaves with the last person it was for. It hides nobody after that,
 * also when the next invitation brings it back.
 */
export const LastPersonJoins: Story = {
  render: function Joining() {
    const [joined, setJoined] = useState(false)
    const [added, setAdded] = useState(false)
    const [ana, bob, li] = STAFF_STORY_MEMBERS
    return (
      <StaffManagerStory
        members={[
          ana!,
          { ...bob!, access: joined ? 'active' : 'invited' },
          ...(added ? [{ ...li!, access: 'invited' as const }] : []),
        ]}
      >
        <Button onClick={() => setJoined(true)}>Bob joins</Button>
        <Button onClick={() => setAdded(true)}>Invite Li</Button>
        <PeoplePage propertyId="prop-1" propertyName="Harbor Hotel" />
      </StaffManagerStory>
    )
  },
  play: async ({ canvasElement }) => {
    const ui = within(canvasElement)
    await userEvent.click(ui.getByRole('radio', { name: 'Not joined (1)' }))
    await expect(ui.queryByText('Ana Jones')).toBeNull()
    await userEvent.click(ui.getByRole('button', { name: 'Bob joins' }))
    await expect(ui.queryByRole('radiogroup', { name: 'Show staff' })).toBeNull()
    await expect(ui.getByText('Ana Jones')).toBeVisible()
    await expect(ui.getByText('Bob Smith')).toBeVisible()
    await userEvent.click(ui.getByRole('button', { name: 'Invite Li' }))
    await expect(ui.getByRole('radio', { name: 'Everyone (3)' })).toBeChecked()
    for (const name of ['Ana Jones', 'Bob Smith', 'Li May'])
      await expect(ui.getByText(name)).toBeVisible()
  },
}

const onInvite = fn()
const onPromote = fn()
const onReplace = fn()
const OWNER = 'Alex Morgan'
function TeamScene({
  admin,
  admins = [OWNER],
  viewerId = 'user-1',
  alertsFor = ['user-2'],
  managerEmail = 'maya@example.com',
}: Readonly<{
  admin: boolean
  admins?: readonly string[]
  viewerId?: string
  alertsFor?: readonly string[]
  managerEmail?: string
}>) {
  const assignments = alertsFor.map((userId) => ({ userId }))
  const roster = teamRoster(
    'prop-1',
    [
      {
        id: '1',
        userId: 'user-1',
        role: 'AccountAdmin',
        rawRole: 'owner',
        name: OWNER,
        email: 'alex@example.com',
      },
      {
        id: '2',
        userId: 'user-2',
        role: 'PropertyManager',
        rawRole: 'admin',
        name: 'Maya Chen',
        email: managerEmail,
      },
    ],
    [{ userId: 'user-1' }, { userId: 'user-2' }],
    [],
  )
  const people = STAFF_STORY_MEMBERS.slice(0, 6).map((member, index) =>
    index === 1
      ? { ...member, managerUserId: 'user-2' }
      : member.displayName === 'Ana Jones'
        ? { ...member, staffMemberId: 'staff-member-4' }
        : member,
  )
  return (
    <StaffManagerStory members={people}>
      <PeoplePage
        propertyId="prop-1"
        propertyName="Harbor Hotel"
        admins={admins}
        onReplace={admin ? onReplace : undefined}
        onPromote={admin ? onPromote : undefined}
        onInvite={admin ? onInvite : undefined}
        managerIds={roster.managerIds}
        managers={
          <>
            <TeamManagers
              roster={roster}
              currentUserId={viewerId}
              propertyName="Harbor Hotel"
              canEditAccess={false}
              assignments={assignments}
              reviewAlerts={
                <TeamReviewAlertsStory
                  managers={roster.managers}
                  assignments={assignments}
                />
              }
              actions={{
                setRoleTarget: fn(),
                setAccessTarget: fn(),
                removeMemberMutation: mockAction(),
                resendMutation: mockAction(),
                cancelMutation: mockAction(),
              }}
            />
            <TeamFeedbackRecipientsStory recipients={OWNER} />
          </>
        }
      />
    </StaffManagerStory>
  )
}

/** An expired invitation offers two controls, with room between them for a thumb. */
function expectRepairsApart(canvasElement: HTMLElement) {
  const tom = within(canvasElement).getByText('Tom Okafor').closest('tr')!
  const [resend, promote] = ['Resend invitation', 'Give manager access'].map((name) =>
    within(tom).getByRole('button', { name }).getBoundingClientRect(),
  )
  const gap = Math.max(promote!.left - resend!.right, promote!.top - resend!.bottom)
  expect(gap).toBeGreaterThan(7)
}

export const AccountTeam: Story = {
  render: () => <TeamScene admin />,
  play: async ({ canvasElement }) => {
    onInvite.mockClear()
    const ui = within(canvasElement)
    await expect(ui.getByText('Also has a QR code')).toBeVisible()
    await expect(ui.getByText('Also a manager')).toBeVisible()
    await expect(ui.getByText('Gets review alerts')).toBeVisible()
    onPromote.mockClear()
    expectRepairsApart(canvasElement)
    const giveAccess = (name: RegExp) =>
      within(ui.getByRole('row', { name })).getByRole('button', {
        name: 'Give manager access',
      })
    onReplace.mockClear()
    await userEvent.click(giveAccess(/Zoe Park/i))
    expect(onReplace).toHaveBeenCalledWith({
      email: 'zoe.park@harbor.example',
      role: 'PropertyManager',
      propertyIds: ['prop-1'],
      target: {
        kind: 'staff',
        participationId: 'person-5',
        portalId: 'portal-5',
        propertyId: 'prop-1',
      },
    })
    await userEvent.click(giveAccess(/Ana Jones/i))
    expect(onPromote).toHaveBeenCalledWith({
      id: 'staff-member-4',
      name: 'Ana Jones',
      role: 'Member',
      hasStaffCode: true,
    })
    await userEvent.click(ui.getByRole('button', { name: 'Add person' }))
    await userEvent.click(ui.getByRole('button', { name: 'Add a manager' }))
    await expect(onInvite).toHaveBeenCalledWith('PropertyManager')
  },
}
/** A manager reads the same on a phone here as in the list of every property's team. */
export const AccountTeamPhone: Story = {
  render: () => <TeamScene admin />,
  decorators: [PageGutterDecorator],
  globals: { viewport: { value: 'phone', isRotated: false } },
  play: ({ canvasElement }) => {
    const ui = within(canvasElement)
    const maya = ui.getByText('maya@example.com').closest('tr')!
    expectRoleUnderEmail(maya, 'maya@example.com', 'Property Manager')
    expectRepairsApart(canvasElement)

    // Alex gets no alerts and has no code: the row ends under the role.
    const alex = ui.getByText('alex@example.com').closest('tr')!
    const role = within(alex).getByText('Account Admin').closest('td')!
    const below =
      alex.getBoundingClientRect().bottom - role.getBoundingClientRect().bottom
    expect(below).toBeLessThan(parseFloat(getComputedStyle(alex).paddingBottom) + 3)
  },
}
/** The narrowest the managers are a table: an address stands on one line, and all of it fits. */
export const AccountTeamTable: Story = {
  render: () => (
    <div style={{ width: 896, maxWidth: '100%' }}>
      <TeamScene admin managerEmail="maya.montgomery@example.com" />
    </div>
  ),
  play: ({ canvasElement }) => {
    const email = within(canvasElement).getByText('maya.montgomery@example.com')
    expect(getComputedStyle(email.closest('tr')!).display).toBe('table-row')
    expect(textLines(email)).toBe(1)
    const scroller = email.closest('table')!.parentElement!
    expect(scroller.scrollWidth).toBe(scroller.clientWidth)
  },
}
/**
 * Read by another manager on a phone, the owner is named on their own card, which also
 * says that they get review alerts. Only the private feedback recipients, once opened,
 * name them a second time.
 */
export const OwnerNamedOnTheirCard390: Story = {
  render: () => (
    <TeamScene admin={false} viewerId="user-2" alertsFor={['user-1', 'user-2']} />
  ),
  decorators: [PageGutterDecorator],
  parameters: { viewport: { defaultViewport: 'mobileStaff' } },
  play: async ({ canvasElement }) => {
    const ui = within(canvasElement)
    expect(window.innerWidth).toBe(390)
    const card = within(ui.getByText('alex@example.com').closest('tr')!)
    await expect(card.getByText(OWNER)).toBeVisible()
    await expect(card.getByText('Gets review alerts')).toBeVisible()
    await expect(ui.getByRole('button', { name: 'Change review alerts' })).toBeVisible()
    const namesOfTheOwner = () => ui.getAllByText(OWNER, { exact: false })
    expect(namesOfTheOwner()).toHaveLength(1)

    await userEvent.click(
      ui.getByRole('button', { name: 'Private feedback by portal (1)' }),
    )
    await expect(ui.getByLabelText('Private feedback recipients')).toHaveTextContent(
      OWNER,
    )
    expect(namesOfTheOwner()).toHaveLength(2)
  },
}
export const LockedChoices: Story = {
  render: () => <TeamScene admin={false} />,
  play: async ({ canvasElement }) => {
    const ui = within(canvasElement)
    await userEvent.click(ui.getByRole('button', { name: 'Add person' }))
    await expect(ui.getByRole('button', { name: 'Add a manager' })).toBeDisabled()
    await expect(ui.getByRole('button', { name: 'Add an Account Admin' })).toBeDisabled()
    await expect(ui.getByRole('button', { name: 'Add staff' })).toBeEnabled()
    for (const choice of ui.getAllByRole('button', { name: /^Add /u }))
      await expect(choice).toHaveAttribute('data-variant', 'outline')
    for (const role of ['Property Manager', 'Staff', 'Account Admin'])
      await expect(ui.getByText(role)).toBeVisible()
    await expect(
      ui.getByText('Can’t add managers, connect Google or change organization settings'),
    ).toBeVisible()
    await expect(
      ui.getAllByText('Ask Alex Morgan to send this invitation.'),
    ).toHaveLength(2)
  },
}
/** With no admin known by name, the choice says which role can send the invitation. */
export const LockedChoicesUnnamedAdmin: Story = {
  render: () => <TeamScene admin={false} admins={[]} />,
  play: async ({ canvasElement }) => {
    const ui = within(canvasElement)
    await userEvent.click(ui.getByRole('button', { name: 'Add person' }))
    await expect(
      ui.getAllByText('Only an Account Admin can send this invitation.'),
    ).toHaveLength(2)
  },
}
