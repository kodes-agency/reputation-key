// The staff management server functions, called as signed-in members over
// PostgreSQL with the real tenant resolution and execution policy: who may
// manage staff at a Property, that a refusal changes nothing, and that a staff
// member of another Organization is not found.

import { describe, expect, it, vi } from 'vitest'
import {
  setupServerFunctionHarness,
  type TestProperty,
} from '#/shared/testing/server-function-harness'
import { acceptInvitation } from './organizations.invitations'
import { inviteMember, updateMemberRole } from './organizations.members'
import { listMemberPropertyAccess } from './organizations.member-access'
import { PORTAL_SEED_CLEANUP_TABLES } from '#/shared/testing/server-function-portal-seeds'

vi.mock(
  '@tanstack/react-start',
  async () => (await import('#/shared/testing/compiled-server-fns')).startServerBuild,
)

import {
  addStaffMember,
  changeStaffInvitationEmail,
  checkStaffBatch,
  checkStaffSource,
  listStaffMembers,
  removeStaffMember,
  renameStaffMember,
  resendStaffInvitation,
  setColleagueListEnabled,
} from './staff-accounts'

const harness = setupServerFunctionHarness({
  // The missing-key cases must also run on machines configured for address recovery.
  env: { PORTAL_ADDRESS_ENCRYPTION_KEYS: undefined },
  cleanupTables: [
    ...PORTAL_SEED_CLEANUP_TABLES,
    'portal_pending_content_changes',
    'portal_page_edits',
  ],
})

const UNKNOWN_ID = '33333333-3333-4333-8333-333333333333'

async function hotel() {
  const organization = await harness.seedOrganization()
  const admin = await harness.seedMember(organization, 'AccountAdmin')
  const manager = await harness.seedMember(organization, 'PropertyManager')
  const outsider = await harness.seedMember(organization, 'PropertyManager')
  const member = await harness.seedMember(organization, 'Member')
  const property = await harness.seedProperty(organization)
  await harness.grantProperty(manager, property)
  const staff = await harness.seedMember(organization, 'Member')
  const participation = await harness.seedStaffParticipation(staff, property, {
    linkUser: false,
  })
  return { organization, admin, manager, outsider, member, property, participation }
}

type Scope = Awaited<ReturnType<typeof hotel>>
type Call = (scope: Scope) => Promise<unknown>

const FUNCTIONS: readonly (readonly [string, Call])[] = [
  [
    'checkStaffSource',
    ({ property }) => checkStaffSource({ data: { propertyId: property.id } }),
  ],
  [
    'checkStaffBatch',
    ({ property }) =>
      checkStaffBatch({
        data: {
          propertyId: property.id,
          rows: [{ email: 'new.person@example.test', displayName: 'New Person' }],
        },
      }),
  ],
  [
    'addStaffMember',
    ({ property }) =>
      addStaffMember({
        data: {
          propertyId: property.id,
          email: 'new.person@example.test',
          displayName: 'New Person',
          operationId: UNKNOWN_ID,
        },
      }),
  ],
  [
    'resendStaffInvitation',
    ({ participation }) =>
      resendStaffInvitation({ data: { participationId: participation.participationId } }),
  ],
  [
    'changeStaffInvitationEmail',
    ({ participation }) =>
      changeStaffInvitationEmail({
        data: {
          participationId: participation.participationId,
          email: 'changed@example.test',
        },
      }),
  ],
  [
    'removeStaffMember',
    ({ participation }) =>
      removeStaffMember({ data: { participationId: participation.participationId } }),
  ],
  [
    'renameStaffMember',
    ({ participation }) =>
      renameStaffMember({
        data: { participationId: participation.participationId, displayName: 'Renamed' },
      }),
  ],
  [
    'listStaffMembers',
    ({ property }) => listStaffMembers({ data: { propertyId: property.id } }),
  ],
  [
    'setColleagueListEnabled',
    ({ property }) =>
      setColleagueListEnabled({ data: { propertyId: property.id, enabled: true } }),
  ],
]

async function participationState(id: string) {
  const { rows } = await harness
    .pool()
    .query(`SELECT display_name, status FROM staff_participations WHERE id = $1`, [id])
  return rows[0]
}

async function participationCount(property: TestProperty) {
  const { rows } = await harness
    .pool()
    .query(`SELECT count(*)::int AS n FROM staff_participations WHERE property_id = $1`, [
      property.id,
    ])
  return rows[0].n as number
}

async function colleagueListEnabled(property: TestProperty) {
  const { rows } = await harness
    .pool()
    .query(
      `SELECT colleague_list_enabled FROM staff_property_settings WHERE property_id = $1`,
      [property.id],
    )
  return rows[0]?.colleague_list_enabled as boolean | undefined
}

const MANAGER_ONLY_BY_ADMIN = 'setColleagueListEnabled'

describe.each(FUNCTIONS)('%s', (name, call) => {
  it('refuses a caller with no session', async () => {
    const scope = await hotel()

    await expect(harness.callAs(null, () => call(scope))).rejects.toMatchObject({
      status: 401,
    })
  })

  it('refuses a PropertyManager the Property was not granted to', async () => {
    const scope = await hotel()

    await expect(harness.callAs(scope.outsider, () => call(scope))).rejects.toMatchObject(
      {
        code: name === MANAGER_ONLY_BY_ADMIN ? 'permission_denied' : 'scope_denied',
        status: 403,
      },
    )
  })

  it('refuses a member whose role has no beta manager access', async () => {
    const scope = await hotel()

    await expect(harness.callAs(scope.member, () => call(scope))).rejects.toMatchObject({
      code: 'beta_role_inactive',
    })
  })
})

describe('a refused call changes nothing', () => {
  it('leaves the staff member and the colleague list as they were', async () => {
    const scope = await hotel()
    const calls = FUNCTIONS.filter(([name]) =>
      ['renameStaffMember', 'removeStaffMember', 'setColleagueListEnabled'].includes(
        name,
      ),
    )

    for (const [, call] of calls) {
      await expect(harness.callAs(scope.member, () => call(scope))).rejects.toMatchObject(
        {
          status: 403,
        },
      )
    }

    expect(await participationState(scope.participation.participationId)).toEqual({
      display_name: 'Polly Smith',
      status: 'active',
    })
    expect(await colleagueListEnabled(scope.property)).toBeUndefined()
  })
})

describe('another Organization', () => {
  async function otherAdmin() {
    const elsewhere = await harness.seedOrganization()
    return harness.seedMember(elsewhere, 'AccountAdmin')
  }

  it.each([
    'resendStaffInvitation',
    'changeStaffInvitationEmail',
    'removeStaffMember',
    'renameStaffMember',
  ])('does not find the staff member for %s', async (name) => {
    const scope = await hotel()
    const call = FUNCTIONS.find(([candidate]) => candidate === name)![1]

    await expect(
      harness.callAs(await otherAdmin(), () => call(scope)),
    ).rejects.toMatchObject({ code: 'participation_not_found', status: 404 })
    expect(await participationState(scope.participation.participationId)).toEqual({
      display_name: 'Polly Smith',
      status: 'active',
    })
  })

  it.each(['checkStaffSource', 'addStaffMember'])(
    'does not find the Property for %s',
    async (name) => {
      const scope = await hotel()
      const call = FUNCTIONS.find(([candidate]) => candidate === name)![1]

      await expect(
        harness.callAs(await otherAdmin(), () => call(scope)),
      ).rejects.toMatchObject({ code: 'property_not_found', status: 409 })
      expect(await participationCount(scope.property)).toBe(1)
    },
  )

  it('answers a batch check for its Property as not found', async () => {
    const scope = await hotel()
    const call = FUNCTIONS.find(([name]) => name === 'checkStaffBatch')![1]

    const answer = await harness.callAs(await otherAdmin(), () => call(scope))

    expect(answer).toMatchObject({ code: 'property_not_found' })
  })

  it('lists no staff of the Property', async () => {
    const scope = await hotel()

    const listed = await harness.callAs(await otherAdmin(), () =>
      listStaffMembers({ data: { propertyId: scope.property.id } }),
    )

    expect(listed.members).toEqual([])
  })

  it('refuses to change the colleague list and writes nothing', async () => {
    const scope = await hotel()

    await expect(
      harness.callAs(await otherAdmin(), () =>
        setColleagueListEnabled({
          data: { propertyId: scope.property.id, enabled: true },
        }),
      ),
    ).rejects.toMatchObject({ status: 403, code: 'forbidden' })
    expect(await colleagueListEnabled(scope.property)).toBeUndefined()
  })
})

describe('an AccountAdmin', () => {
  it('lists the staff of the Property', async () => {
    const { admin, property, participation } = await hotel()

    const listed = await harness.callAs(admin, () =>
      listStaffMembers({ data: { propertyId: property.id } }),
    )

    expect(listed.members.map((member) => member.participationId)).toEqual([
      participation.participationId,
    ])
  })

  it('renames a staff member', async () => {
    const { admin, participation } = await hotel()

    const answer = await harness.callAs(admin, () =>
      renameStaffMember({
        data: { participationId: participation.participationId, displayName: 'Renamed' },
      }),
    )

    expect(answer).toEqual({ renamed: true })
    expect(await participationState(participation.participationId)).toMatchObject({
      display_name: 'Renamed',
    })
  })

  it('removes a staff member', async () => {
    const { admin, participation } = await hotel()

    const answer = await harness.callAs(admin, () =>
      removeStaffMember({ data: { participationId: participation.participationId } }),
    )

    expect(answer).toEqual({ removed: true })
    expect(await participationState(participation.participationId)).toMatchObject({
      status: 'archived',
    })
  })

  it('turns the colleague list on for the Property', async () => {
    const { admin, property } = await hotel()

    const answer = await harness.callAs(admin, () =>
      setColleagueListEnabled({ data: { propertyId: property.id, enabled: true } }),
    )

    expect(answer).toEqual({ enabled: true })
    expect(await colleagueListEnabled(property)).toBe(true)
  })
})

describe('a PropertyManager the Property was granted to', () => {
  it('lists, renames and removes staff', async () => {
    const { manager, property, participation } = await hotel()

    const listed = await harness.callAs(manager, () =>
      listStaffMembers({ data: { propertyId: property.id } }),
    )
    const renamed = await harness.callAs(manager, () =>
      renameStaffMember({
        data: { participationId: participation.participationId, displayName: 'Renamed' },
      }),
    )
    const removed = await harness.callAs(manager, () =>
      removeStaffMember({ data: { participationId: participation.participationId } }),
    )

    expect(listed.members).toHaveLength(1)
    expect(renamed).toEqual({ renamed: true })
    expect(removed).toEqual({ removed: true })
  })

  it('may not change the colleague list', async () => {
    const { manager, property } = await hotel()

    await expect(
      harness.callAs(manager, () =>
        setColleagueListEnabled({ data: { propertyId: property.id, enabled: true } }),
      ),
    ).rejects.toMatchObject({ code: 'permission_denied', status: 403 })
    expect(await colleagueListEnabled(property)).toBeUndefined()
  })
})

describe('adding staff before Portal address recovery is configured', () => {
  it.each(['checkStaffSource', 'addStaffMember'])(
    'answers %s with its actionable code and adds nobody',
    async (name) => {
      const scope = await hotel()
      const call = FUNCTIONS.find(([candidate]) => candidate === name)![1]

      await expect(harness.callAs(scope.admin, () => call(scope))).rejects.toMatchObject({
        code: 'address_keyring_missing',
        status: 409,
      })
      expect(await participationCount(scope.property)).toBe(1)
    },
  )

  it('flags the batch check with the same code', async () => {
    const scope = await hotel()
    const call = FUNCTIONS.find(([name]) => name === 'checkStaffBatch')![1]

    const answer = await harness.callAs(scope.admin, () => call(scope))

    expect(answer).toMatchObject({ code: 'address_keyring_missing' })
  })
})

describe('invitations', () => {
  it.each(['invited', 'active'])(
    'requires the reserved staff page to be live on access retry (%s)',
    async (access) => {
      const { admin, member, property, participation } = await hotel()
      const pool = harness.pool()
      const input = {
        operationId: UNKNOWN_ID,
        propertyId: property.id,
        displayName: 'Polly Smith',
        email: access === 'active' ? member.email : 'new.person@example.test',
      }
      const setState = (state: string) =>
        pool.query('UPDATE portals SET publication_state = $1 WHERE id = $2', [
          state,
          participation.personalPortal!.id,
        ])
      await setState('published')
      await pool.query(
        `INSERT INTO staff_onboardings
         (id, organization_id, property_id, email, display_name, requested_by, status, step,
          staff_participant_id, staff_participation_id, portal_id, invitation_id, failure_code)
       VALUES ($1, $2, $3, $4, $5, $6, 'failed', 'access', $7, $8, $9, gen_random_uuid(), 'rate_limited')`,
        [
          input.operationId,
          property.organizationId,
          property.id,
          input.email,
          input.displayName,
          admin.userId,
          participation.participantId,
          participation.participationId,
          participation.personalPortal!.id,
        ],
      )
      const retry = () => harness.callAs(admin, () => addStaffMember({ data: input }))
      await setState('disabled')
      await expect(retry()).resolves.toMatchObject({
        step: 'access',
        status: 'failed',
        code: 'personal_portal_review_required',
      })
      expect(
        (
          await pool.query(
            `SELECT id FROM invitation WHERE "staffParticipationId" = $1
       UNION ALL SELECT id::text FROM staff_user_links WHERE staff_participant_id = $2`,
            [participation.participationId, participation.participantId],
          )
        ).rows,
      ).toEqual([])
      await setState('published')
      await expect(retry()).resolves.toMatchObject({ status: 'done', access })
    },
  )

  it('refuses a resend for a staff member whose invitation has ended', async () => {
    const { admin, participation } = await hotel()

    await expect(
      harness.callAs(admin, () =>
        resendStaffInvitation({
          data: { participationId: participation.participationId },
        }),
      ),
    ).rejects.toMatchObject({ code: 'participation_not_found', status: 404 })
  })

  it('refuses to change the email of an invitation that was not issued', async () => {
    const { admin, participation } = await hotel()

    await expect(
      harness.callAs(admin, () =>
        changeStaffInvitationEmail({
          data: {
            participationId: participation.participationId,
            email: 'changed@example.test',
          },
        }),
      ),
    ).rejects.toMatchObject({ code: 'operation_conflict', status: 409 })
  })
})

it('grants and withdraws manager access without replacing the joined staff pass', async () => {
  const { organization, admin, property, manager } = await hotel()
  const staff = await harness.seedMember(organization, 'Member')
  const portal = await harness.seedPublishedPortal(property, {
    kind: 'personal',
    name: 'Joanna Park',
    publicName: 'Hotel',
    state: 'published',
  })
  const { participationId } = await harness.seedStaffParticipation(staff, property, {
    personalPortal: portal,
  })
  const roster = async (viewer: typeof admin) => {
    const list = await harness.callAs(viewer, () =>
      listStaffMembers({ data: { propertyId: property.id } }),
    )
    return list.members.find((row) => row.participationId === participationId)
  }
  const access = async () =>
    (await harness.callAs(admin, () => listMemberPropertyAccess())).access.find(
      (row) => row.userId === staff.userId,
    )
  const memberId = `member-${staff.userId}`
  expect(await roster(manager)).not.toHaveProperty('staffMemberId')
  expect(await roster(admin)).toMatchObject({
    access: 'active',
    portalId: portal.id,
    staffMemberId: memberId,
  })
  const promote = () =>
    updateMemberRole({
      data: { memberId, role: 'PropertyManager', propertyIds: [property.id] },
    })
  await expect(harness.callAs(manager, promote)).rejects.toMatchObject({
    code: 'permission_denied',
  })
  await harness.callAs(admin, promote)
  expect(await access()).toMatchObject({ propertyIds: [property.id] })
  expect(await roster(admin)).toMatchObject({
    access: 'active',
    portalId: portal.id,
    managerUserId: staff.userId,
  })
  await harness.callAs(admin, () =>
    updateMemberRole({ data: { memberId, role: 'Member' } }),
  )
  expect(await access()).toBeUndefined()
  expect(await roster(admin)).toMatchObject({
    access: 'active',
    portalId: portal.id,
    staffMemberId: memberId,
  })
  const sameToken = await harness
    .pool()
    .query('SELECT id FROM portal_tokens WHERE portal_id=$1 AND revoked_at IS NULL', [
      portal.id,
    ])
  expect(sameToken.rows).toEqual([{ id: portal.tokenId }])
})

describe('replace an open invitation', () => {
  async function pendingStaff() {
    const { admin, organization, property, manager } = await hotel()
    const visitor = await harness.seedVisitor()
    const portal = await harness.seedPublishedPortal(property, {
      kind: 'personal',
      name: 'Invited staff',
      publicName: 'Harbor',
      state: 'published',
    })
    const { participationId } = await harness.seedStaffParticipation(admin, property, {
      linkUser: false,
      personalPortal: portal,
    })
    const invite = await harness.seedInvitation(organization, {
      inviter: admin,
      email: visitor.email,
      role: 'Member',
    })
    await harness
      .pool()
      .query('UPDATE invitation SET "staffParticipationId"=$1 WHERE id=$2', [
        participationId,
        invite.id,
      ])
    const replace = {
      kind: 'staff',
      participationId,
      propertyId: property.id,
      portalId: portal.id,
    } as const
    const input = {
      email: invite.email,
      role: 'PropertyManager' as const,
      propertyIds: [property.id],
      replace,
    }
    const status = async () =>
      (
        await harness.pool().query(
          `
      SELECT i.status, p.status AS participation, c.publication_state AS portal
      FROM invitation i JOIN staff_participations p ON i."staffParticipationId"=p.id::text
      JOIN portals c ON c.id=p.personal_portal_id WHERE i.id=$1`,
          [invite.id],
        )
      ).rows[0]
    return { admin, manager, visitor, organization, property, input, status, invite }
  }
  const unchanged = { status: 'pending', participation: 'active', portal: 'published' }
  it('replaces one pending staff invitation and its live personal code, once', async () => {
    const { admin, visitor, invite, input, status } = await pendingStaff()
    const send = () => harness.callAs(admin, () => inviteMember({ data: input }))
    const result = await send()
    expect(await status()).toEqual({
      status: 'canceled',
      participation: 'archived',
      portal: 'archived',
    })
    await expect(send()).rejects.toMatchObject({ code: 'invitation_not_found' })
    const links = await harness
      .pool()
      .query("SELECT id FROM invitation WHERE email=$1 AND status='pending'", [
        input.email,
      ])
    expect(links.rows).toEqual([{ id: result.invitationId }])
    await expect(
      harness.callAs(visitor, () =>
        acceptInvitation({ data: { invitationId: invite.id } }),
      ),
    ).rejects.toMatchObject({ status: 404 })
    await harness.callAs(visitor, () =>
      acceptInvitation({ data: { invitationId: result.invitationId } }),
    )
    const { rows } = await harness
      .pool()
      .query('SELECT role FROM member WHERE "userId"=$1', [visitor.userId])
    expect(rows).toEqual([{ role: 'admin' }])
  })
  it('rolls back code retirement and link cancellation if manager grants are refused', async () => {
    const { admin, input, status } = await pendingStaff()
    await expect(
      harness.callAs(admin, () =>
        inviteMember({ data: { ...input, propertyIds: [UNKNOWN_ID] } }),
      ),
    ).rejects.toMatchObject({ code: 'validation_error' })
    expect(await status()).toEqual(unchanged)
    const result = await harness.callAs(admin, () => inviteMember({ data: input }))
    expect(result.invitationId).toBeTruthy()
  })
  it('rejects manager callers, stale portal references, wrong kind and alien organizations', async () => {
    const { admin, manager, invite, input, status } = await pendingStaff()
    const other = await harness.seedOrganization()
    const outsider = await harness.seedMember(other, 'AccountAdmin')
    const elsewhere = await harness.seedProperty(other)
    const send = () => inviteMember({ data: input })
    await expect(harness.callAs(manager, send)).rejects.toMatchObject({ status: 403 })
    await expect(
      harness.callAs(outsider, () =>
        inviteMember({
          data: {
            ...input,
            propertyIds: [elsewhere.id],
            replace: { ...input.replace, propertyId: elsewhere.id },
          },
        }),
      ),
    ).rejects.toMatchObject({ status: 404 })
    await expect(
      harness.callAs(admin, () =>
        inviteMember({
          data: { ...input, replace: { ...input.replace, portalId: UNKNOWN_ID } },
        }),
      ),
    ).rejects.toMatchObject({ status: 404 })
    await expect(
      harness.callAs(admin, () =>
        inviteMember({
          data: { ...input, replace: { kind: 'manager', invitationId: invite.id } },
        }),
      ),
    ).rejects.toMatchObject({ status: 404 })
    expect(await status()).toEqual(unchanged)
  })
  it('rotates a manager invitation with new terms but the same recipient', async () => {
    const { organization, admin, property } = await hotel()
    const old = await harness.seedInvitation(organization, {
      inviter: admin,
      role: 'AccountAdmin',
    })
    const data = {
      email: old.email,
      role: 'PropertyManager' as const,
      propertyIds: [property.id],
      replace: { kind: 'manager' as const, invitationId: old.id },
    }
    await expect(
      harness.callAs(admin, () =>
        inviteMember({ data: { ...data, email: 'different@example.test' } }),
      ),
    ).rejects.toMatchObject({ status: 404 })
    const result = await harness.callAs(admin, () => inviteMember({ data }))
    const links = await harness
      .pool()
      .query(
        'SELECT id, role, status, "propertyIds" FROM invitation WHERE email=$1 ORDER BY status',
        [old.email],
      )
    expect(links.rows).toEqual([
      { id: old.id, role: 'owner', status: 'canceled', propertyIds: null },
      {
        id: result.invitationId,
        role: 'admin',
        status: 'pending',
        propertyIds: JSON.stringify([property.id]),
      },
    ])
  })
})
