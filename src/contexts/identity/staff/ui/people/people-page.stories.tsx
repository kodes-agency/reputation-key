import type { Meta, StoryObj } from '@storybook/react'
import { expect, userEvent, within, fn } from 'storybook/test'
import { PeoplePage } from './people-page'
import { teamRoster, TeamManagers } from './team-managers'
import { mockAction } from '../../../../../../.storybook/mocks/mock-action'
import {
  StaffManagerStory,
  STAFF_STORY_MEMBERS,
  STAFF_VIEWPORTS,
} from '../../../../../../.storybook/staff-manager-fixtures'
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
export const Phone375: Story = {
  globals: { viewport: { value: 'phone', isRotated: false } },
}
export const Tablet768: Story = {
  globals: { viewport: { value: 'tablet', isRotated: false } },
}
export const Desktop1440: Story = {
  globals: { viewport: { value: 'desktop', isRotated: false } },
}

export const LongNames320: Story = {
  render: () => (
    <StaffManagerStory
      members={[
        {
          ...STAFF_STORY_MEMBERS[0]!,
          displayName: 'Alexandria ' + 'Montgomery '.repeat(8),
          email: 'alexandria.long.address.for.the.property@example.com',
        },
      ]}
    >
      <PeoplePage propertyId="prop-1" propertyName="Harbor Hotel" />
    </StaffManagerStory>
  ),
  globals: { viewport: { value: 'narrow', isRotated: false } },
}

const onInvite = fn()
const onPromote = fn()
const onReplace = fn()
function TeamScene({ admin }: Readonly<{ admin: boolean }>) {
  const roster = teamRoster(
    'prop-1',
    [
      {
        id: '1',
        userId: 'user-1',
        role: 'AccountAdmin',
        rawRole: 'owner',
        name: 'Alex Morgan',
        email: 'alex@example.com',
      },
      {
        id: '2',
        userId: 'user-2',
        role: 'PropertyManager',
        rawRole: 'admin',
        name: 'Maya Chen',
        email: 'maya@example.com',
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
        admins={['Alex Morgan']}
        onReplace={admin ? onReplace : undefined}
        onPromote={admin ? onPromote : undefined}
        onInvite={admin ? onInvite : undefined}
        managerIds={roster.managerIds}
        managers={
          <TeamManagers
            roster={roster}
            currentUserId="user-1"
            propertyName="Harbor Hotel"
            canEditAccess={false}
            assignments={[{ userId: 'user-2' }]}
            reviewAlerts="Review alerts go to Maya Chen"
            actions={{
              setRoleTarget: fn(),
              setAccessTarget: fn(),
              removeMemberMutation: mockAction(),
              resendMutation: mockAction(),
              cancelMutation: mockAction(),
            }}
          />
        }
      />
    </StaffManagerStory>
  )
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
export const LockedChoices: Story = {
  render: () => <TeamScene admin={false} />,
  play: async ({ canvasElement }) => {
    const ui = within(canvasElement)
    await userEvent.click(ui.getByRole('button', { name: 'Add person' }))
    await expect(ui.getByRole('button', { name: 'Add a manager' })).toBeDisabled()
    await expect(ui.getByRole('button', { name: 'Add an account admin' })).toBeDisabled()
    await expect(ui.getByRole('button', { name: 'Add staff' })).toBeEnabled()
  },
}
