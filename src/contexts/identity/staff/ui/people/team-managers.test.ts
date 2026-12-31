import { expect, it } from 'vitest'
import { directoryManagers } from './team-directory'
import { teamRoster } from './team-managers'
import type { MemberRow } from '#/contexts/identity/members/ui/member-table'
import type { OrganizationInvitation } from '#/contexts/identity/members/invitation.contracts'

function member(id: string, role: MemberRow['role']): MemberRow {
  return {
    id,
    userId: id,
    name: 'Sam Lee',
    email: 'sam@example.com',
    role,
    rawRole: 'admin',
  }
}

function invitation(
  id: string,
  role: OrganizationInvitation['role'],
  ...propertyIds: string[]
): OrganizationInvitation {
  return {
    id,
    email: 'waiting@example.com',
    role,
    rawRole: 'admin',
    status: 'pending',
    createdAt: new Date(),
    expiresAt: new Date(),
    inviterName: null,
    properties: propertyIds.map((property) => ({ id: property, name: property })),
  }
}

it('keeps only eligible managers at this property, even when names and addresses match', () => {
  const roster = teamRoster(
    'harbor',
    [
      member('owner', 'AccountAdmin'),
      member('elsewhere', 'PropertyManager'),
      member('here', 'PropertyManager'),
      member('staff', 'Member'),
    ],
    [{ userId: 'owner' }, { userId: 'here' }, { userId: 'staff' }],
    [],
  )
  expect(roster.managers.map((row) => row.id)).toEqual(['owner', 'here'])
  expect([...roster.managerIds]).toEqual(['owner', 'here'])
})
it('includes an all-property invitation, but leaves out unrelated, staff and unscoped manager invites', () => {
  const roster = teamRoster(
    'harbor',
    [],
    [],
    [
      invitation('owner', 'AccountAdmin'),
      invitation('here', 'PropertyManager', 'elsewhere', 'harbor'),
      invitation('elsewhere', 'PropertyManager', 'elsewhere'),
      invitation('no-property', 'PropertyManager'),
      invitation('staff', 'Member', 'harbor'),
      invitation('legacy', null, 'harbor'),
    ],
  )
  expect(roster.invitations.map((invite) => invite.id)).toEqual(['owner', 'here'])
})

it('keeps staff out of the admin manager table and matches alerts and codes by authorized user id', () => {
  const members = [
    member('owner', 'AccountAdmin'),
    member('here', 'PropertyManager'),
    member('staff', 'Member'),
  ]
  const directory = directoryManagers(members, [
    {
      id: 'p1',
      name: 'Harbor',
      alerts: [{ userId: 'owner' }],
      members: [{ managerUserId: 'here', portalId: 'code', access: 'active' }],
    },
    {
      id: 'p2',
      name: 'Deck',
      alerts: [{ userId: 'here' }],
      members: [{ managerUserId: 'owner', portalId: 'stale', access: 'failed' }],
    },
  ])
  expect(
    directory.map((row) => ({
      id: row.id,
      alerts: row.reviewAlerts,
      code: row.hasStaffCode,
    })),
  ).toEqual([
    { id: 'owner', alerts: ['Harbor'], code: false },
    { id: 'here', alerts: ['Deck'], code: true },
  ])
})
