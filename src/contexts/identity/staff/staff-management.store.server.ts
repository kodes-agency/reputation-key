import { replaceStaffInvitation } from './staff-invitation-correction.server'
import { sql } from 'drizzle-orm'
import type { Database } from '#/shared/db/index'
import type {
  StaffManagementStore,
  StaffRemovalTarget,
} from './staff-management-store.port.server'
import type { StaffOnboarding } from '../domain/staff-account'
import { staffAccountError } from '../domain/staff-account'
import { lockStaffAddresses } from './staff-address-lease.server'

type StaffListRow = Awaited<ReturnType<StaffManagementStore['list']>>[number]

export const createStaffManagementStore = (
  db: Database,
  clock: () => Date,
  invitationExpiresInMs: number,
): StaffManagementStore => ({
  replaceInvitation: replaceStaffInvitation(db, clock, invitationExpiresInMs),
  removalsForUser: async (org, userId) => {
    const rows = await db.execute(sql`SELECT DISTINCT p.id FROM staff_participations p
      JOIN staff_user_links l ON l.organization_id = p.organization_id AND l.staff_participant_id = p.staff_participant_id
      LEFT JOIN staff_onboardings o ON o.organization_id = p.organization_id AND o.staff_participation_id = p.id
      WHERE p.organization_id = ${org} AND l.user_id = ${userId} AND (l.effective_to IS NULL OR l.end_reason = 'staff_removed')
        AND (p.personal_portal_id IS NOT NULL OR o.id IS NOT NULL) AND (p.status = 'active' OR p.archive_reason = 'staff_removed') ORDER BY p.id`)
    return rows.rows.map((row) => String(row.id))
  },
  target: async (org, participationId) => {
    const result =
      await db.execute(sql`SELECT p.id AS "participationId", p.property_id AS "propertyId", p.staff_participant_id AS "participantId", COALESCE(p.personal_portal_id, CASE WHEN EXISTS (SELECT 1 FROM portals portal WHERE portal.organization_id = p.organization_id AND portal.id = o.portal_id) THEN o.portal_id ELSE NULL END) AS "portalId", u.id AS "userId", (l.id IS NOT NULL AND l.effective_to IS NULL) AS "hasLink", m.id AS "memberId", m.role AS "memberRole", COALESCE(CASE WHEN o.status IN ('running', 'failed') THEN o.email ELSE NULL END, u.email, pending.email, o.email) AS email,
      (p.status = 'active' AND p.ended_at IS NULL) AS active,
      (p.archive_reason = 'staff_removed_complete' OR (p.status = 'archived' AND EXISTS (SELECT 1 FROM portals portal WHERE portal.organization_id = p.organization_id AND portal.id = COALESCE(p.personal_portal_id, o.portal_id) AND portal.publication_state = 'archived') AND NOT EXISTS (SELECT 1 FROM staff_onboardings unfinished WHERE unfinished.organization_id = p.organization_id AND unfinished.staff_participation_id = p.id AND unfinished.status IN ('running', 'failed')))) IS TRUE AS "removalComplete",
      EXISTS (SELECT 1 FROM staff_user_links current_link JOIN staff_participations other ON other.organization_id = current_link.organization_id AND other.staff_participant_id = current_link.staff_participant_id WHERE current_link.organization_id = p.organization_id AND current_link.user_id = u.id AND current_link.effective_from <= ${clock()} AND current_link.effective_to IS NULL AND other.status = 'active' AND other.ended_at IS NULL) AS "otherParticipations"
      FROM staff_participations p LEFT JOIN staff_onboardings o ON o.organization_id = p.organization_id AND o.staff_participation_id = p.id LEFT JOIN LATERAL (SELECT * FROM staff_user_links l WHERE l.organization_id = p.organization_id AND l.staff_participant_id = p.staff_participant_id AND (l.effective_to IS NULL OR l.end_reason = 'staff_removed') ORDER BY l.effective_from DESC LIMIT 1) l ON true
      LEFT JOIN LATERAL (SELECT email FROM invitation WHERE "organizationId" = p.organization_id AND "staffParticipationId" = p.id::text ORDER BY (id = o.invitation_id) DESC NULLS LAST, "createdAt" DESC, id DESC LIMIT 1) pending ON true
      LEFT JOIN "user" u ON u.id = l.user_id OR (l.user_id IS NULL AND lower(u.email) = lower(COALESCE(o.email, pending.email)))
      LEFT JOIN member m ON m."organizationId" = p.organization_id AND m."userId" = u.id WHERE p.organization_id = ${org} AND p.id = ${participationId}::uuid AND (p.personal_portal_id IS NOT NULL OR o.id IS NOT NULL)`)
    if (result.rows[0]) return result.rows[0] as StaffRemovalTarget
    const unfinished = await db.execute(
      sql`SELECT staff_participation_id AS "participationId", property_id AS "propertyId", staff_participant_id AS "participantId", CASE WHEN EXISTS (SELECT 1 FROM portals p WHERE p.organization_id = staff_onboardings.organization_id AND p.id = staff_onboardings.portal_id) THEN portal_id ELSE NULL END AS "portalId", email, (status = 'cancelled' AND NOT EXISTS (SELECT 1 FROM portals p WHERE p.organization_id = staff_onboardings.organization_id AND p.id = staff_onboardings.portal_id AND p.publication_state <> 'archived')) AS "removalComplete" FROM staff_onboardings WHERE organization_id = ${org} AND staff_participation_id = ${participationId}::uuid AND status IN ('running', 'failed', 'cancelled')`,
    )
    return unfinished.rows[0]
      ? ({
          ...unfinished.rows[0],
          userId: null,
          memberId: null,
          memberRole: null,
          otherParticipations: false,
          active: false,
        } as StaffRemovalTarget)
      : null
  },
  denyAccess: async (org, target) => {
    await db.transaction(async (tx) => {
      // Acceptance locks the invitation and then this row: take them in the same
      // order, so it either precedes removal or sees the ended participation.
      await tx.execute(
        sql`SELECT id FROM invitation WHERE "organizationId" = ${org} AND "staffParticipationId" = ${target.participationId} ORDER BY id FOR UPDATE`,
      )
      await tx.execute(
        sql`SELECT id FROM staff_participations WHERE organization_id = ${org} AND id = ${target.participationId}::uuid FOR UPDATE`,
      )
      await tx.execute(
        sql`UPDATE invitation SET status = 'canceled' WHERE "organizationId" = ${org} AND "staffParticipationId" = ${target.participationId} AND status IN ('pending', 'expired')`,
      )
      await tx.execute(
        sql`UPDATE portal_responsibilities SET effective_to = greatest(${clock()}, effective_from + interval '1 millisecond'), end_reason = 'staff_removed' WHERE organization_id = ${org} AND staff_participation_id = ${target.participationId}::uuid AND effective_to IS NULL`,
      )
      await tx.execute(
        sql`UPDATE staff_participations SET status = 'archived', ended_at = COALESCE(ended_at, ${clock()}), archive_reason = 'staff_removed', revision = revision + 1, updated_at = ${clock()} WHERE organization_id = ${org} AND id = ${target.participationId}::uuid AND status <> 'archived'`,
      )
      await tx.execute(
        sql`UPDATE staff_user_links l SET effective_to = greatest(${clock()}, effective_from + interval '1 millisecond'), end_reason = 'staff_removed' WHERE organization_id = ${org} AND staff_participant_id = ${target.participantId}::uuid AND effective_to IS NULL AND NOT EXISTS (SELECT 1 FROM staff_participations p WHERE p.organization_id = l.organization_id AND p.staff_participant_id = l.staff_participant_id AND p.status = 'active')`,
      )
    })
  },
  cancelOnboardings: async (org, target) => {
    await db.execute(
      sql`UPDATE staff_onboardings SET status = 'cancelled', email = NULL, display_name = NULL, updated_at = ${clock()} WHERE organization_id = ${org} AND property_id = ${target.propertyId}::uuid AND status IN ('running', 'failed') AND staff_participation_id = ${target.participationId}::uuid`,
    )
  },
  completeRemoval: async (org, target) => {
    await db.execute(
      sql`UPDATE staff_participations SET archive_reason = 'staff_removed_complete', revision = revision + 1, updated_at = ${clock()} WHERE organization_id = ${org} AND id = ${target.participationId}::uuid AND status = 'archived' AND archive_reason = 'staff_removed'`,
    )
  },
  propertiesForParticipant: async (org, participantId) => {
    const rows = await db.execute(
      sql`SELECT DISTINCT property_id AS id FROM staff_participations WHERE organization_id = ${org} AND staff_participant_id = ${participantId}::uuid AND status = 'active' AND ended_at IS NULL`,
    )
    return rows.rows.map((row) => String(row.id))
  },
  rename: async (org, target, displayName, writePortalNames, authorizedPropertyIds) => {
    await db.transaction(async (tx) => {
      await tx.execute(
        sql`SELECT id FROM staff_participants WHERE organization_id = ${org} AND id = ${target.participantId}::uuid FOR UPDATE`,
      )
      const properties = await tx.execute(
        sql`SELECT DISTINCT property_id AS id FROM staff_participations WHERE organization_id = ${org} AND staff_participant_id = ${target.participantId}::uuid AND status = 'active' AND ended_at IS NULL`,
      )
      if (properties.rows.some((row) => !authorizedPropertyIds.includes(String(row.id))))
        throw staffAccountError(
          'operation_conflict',
          'This person works at another Property now. Refresh Staff before renaming them',
        )

      const participation = await tx.execute(
        sql`SELECT id, status, ended_at FROM staff_participations WHERE organization_id = ${org} AND id = ${target.participationId}::uuid FOR UPDATE`,
      )
      if (participation.rows[0]?.status !== 'active' || participation.rows[0].ended_at)
        throw staffAccountError(
          'participation_not_found',
          'This staff participation has ended. Refresh Staff before trying again',
        )
      await tx.execute(
        sql`UPDATE staff_participants SET display_name = ${displayName}, revision = revision + 1, updated_at = ${clock()} WHERE organization_id = ${org} AND id = ${target.participantId}::uuid`,
      )
      await tx.execute(
        sql`UPDATE staff_participations SET display_name = ${displayName}, revision = revision + 1, updated_at = ${clock()} WHERE organization_id = ${org} AND staff_participant_id = ${target.participantId}::uuid AND status = 'active' AND ended_at IS NULL`,
      )
      const portals = await tx.execute(
        sql`SELECT personal_portal_id AS id FROM staff_participations WHERE organization_id = ${org} AND staff_participant_id = ${target.participantId}::uuid AND personal_portal_id IS NOT NULL AND status = 'active' AND ended_at IS NULL`,
      )
      await writePortalNames(
        tx,
        portals.rows.map((row) => String(row.id)),
      )
    })
  },
  list: async (org, property) => {
    const result =
      await db.execute<StaffListRow>(sql`WITH roster AS (SELECT p.id AS "participationId", CASE WHEN m.role IN ('owner', 'admin') AND p.status = 'active' AND l.effective_from <= ${clock()} THEN m."userId" END AS "managerUserId",
      CASE WHEN m.role = 'member' AND p.status = 'active' AND p.personal_portal_id IS NOT NULL AND l.effective_from <= ${clock()} THEN m.id END AS "staffMemberId", person.display_name AS "displayName", CASE WHEN l.id IS NULL THEN NULL ELSE GREATEST(l.effective_from, p.started_at) END AS "joinedAt", p.personal_portal_id AS "portalId", COALESCE(u.email, i.email, o.email) AS email,
      CASE WHEN p.status = 'archived' THEN 'failed' WHEN o.status IN ('running', 'failed') THEN 'failed' WHEN l.id IS NOT NULL AND m.id IS NOT NULL THEN 'active' WHEN i."expiresAt" <= ${clock()} THEN 'invite_expired' ELSE 'invited' END AS access,
      CASE WHEN p.status = 'archived' THEN 'removal' WHEN o.status IN ('running', 'failed') THEN o.step ELSE NULL END AS step, CASE WHEN p.status = 'archived' THEN 'removal_incomplete' WHEN o.status = 'done' AND l.id IS NOT NULL AND m.id IS NOT NULL THEN NULL WHEN o.failure_code IS NOT NULL THEN o.failure_code ELSE NULL END AS code, o.id AS "operationId",
      (m.role = 'member' AND NOT EXISTS (SELECT 1 FROM staff_user_links other_link JOIN staff_participations other ON other.organization_id = other_link.organization_id AND other.staff_participant_id = other_link.staff_participant_id WHERE other_link.user_id = l.user_id AND other_link.effective_from <= ${clock()} AND other_link.effective_to IS NULL AND other.status = 'active' AND other.ended_at IS NULL AND other.id <> p.id)) IS TRUE AS "endsSignIn", CASE WHEN g.id IS NULL THEN NULL ELSE json_build_object('id', g.id, 'name', g.name) END AS "group"
      FROM staff_participations p JOIN staff_participants person ON person.organization_id = p.organization_id AND person.id = p.staff_participant_id
      LEFT JOIN portals portal ON portal.organization_id = p.organization_id AND portal.property_id = p.property_id AND portal.id = p.personal_portal_id
      LEFT JOIN staff_user_links l ON l.organization_id = p.organization_id AND l.staff_participant_id = p.staff_participant_id AND l.effective_to IS NULL
      LEFT JOIN member m ON m."organizationId" = l.organization_id AND m."userId" = l.user_id LEFT JOIN "user" u ON u.id = l.user_id
      LEFT JOIN staff_onboardings o ON o.organization_id = p.organization_id AND o.staff_participation_id = p.id
      LEFT JOIN LATERAL (SELECT * FROM invitation i WHERE i."organizationId" = p.organization_id AND i."staffParticipationId" = p.id::text ORDER BY (i.id = o.invitation_id) DESC NULLS LAST, i."createdAt" DESC, i.id DESC LIMIT 1) i ON true
      LEFT JOIN portal_group_memberships gm ON gm.organization_id = p.organization_id AND gm.property_id = p.property_id AND gm.portal_id = p.personal_portal_id AND gm.effective_to IS NULL
      LEFT JOIN portal_groups g ON g.organization_id = p.organization_id AND g.property_id = p.property_id AND g.id = gm.portal_group_id AND g.deleted_at IS NULL
      WHERE p.organization_id = ${org} AND p.property_id = ${property}::uuid AND (p.personal_portal_id IS NOT NULL OR o.id IS NOT NULL) AND (p.status = 'active' OR (p.archive_reason = 'staff_removed' AND portal.publication_state <> 'archived')))
      SELECT * FROM roster UNION ALL
      SELECT o.staff_participation_id AS "participationId", NULL AS "managerUserId", NULL AS "staffMemberId", o.display_name AS "displayName", NULL::timestamptz AS "joinedAt", CASE WHEN EXISTS (SELECT 1 FROM portals p WHERE p.organization_id = o.organization_id AND p.id = o.portal_id) THEN o.portal_id ELSE NULL END AS "portalId", o.email, 'failed' AS access, o.step, o.failure_code AS code, o.id AS "operationId", false AS "endsSignIn", CASE WHEN g.id IS NULL THEN NULL ELSE json_build_object('id', g.id, 'name', g.name) END AS "group"
      FROM staff_onboardings o LEFT JOIN portal_groups g ON g.organization_id = o.organization_id AND g.property_id = o.property_id AND g.id = o.portal_group_id AND g.deleted_at IS NULL WHERE o.organization_id = ${org} AND o.property_id = ${property}::uuid AND o.status IN ('running', 'failed') AND NOT EXISTS (SELECT 1 FROM roster r WHERE r."participationId" = o.staff_participation_id)
      ORDER BY "displayName", "participationId"`)
    return result.rows
  },
  getColleagues: async (org, property) => {
    const result = await db.execute(
      sql`SELECT colleague_list_enabled AS enabled FROM staff_property_settings WHERE organization_id = ${org} AND property_id = ${property}::uuid`,
    )
    return result.rows[0]?.enabled === true
  },
  setColleagues: async (org, property, enabled, actor) => {
    // Account admins hold organization-wide authority. Bind the target to that
    // organization in the write itself, even when there is no staff roster yet.
    const changed = await db.execute(sql`
      INSERT INTO staff_property_settings
        (organization_id, property_id, colleague_list_enabled, updated_by, updated_at)
      SELECT organization_id, id, ${enabled}, ${actor}, ${clock()}
      FROM properties
      WHERE organization_id = ${org} AND id = ${property}::uuid AND deleted_at IS NULL
      ON CONFLICT (organization_id, property_id) DO UPDATE SET
        colleague_list_enabled = EXCLUDED.colleague_list_enabled,
        updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at
      RETURNING property_id
    `)
    if (!changed.rows.length)
      throw staffAccountError('forbidden', 'Choose a property you can manage')
  },
  renewInvitation: async (org, participation) =>
    db.transaction(async (tx) => {
      const open = await tx.execute(
        sql`SELECT lower(email) AS email FROM invitation WHERE "organizationId" = ${org} AND "staffParticipationId" = ${participation} AND status IN ('pending', 'expired')`,
      )
      await lockStaffAddresses(
        tx,
        open.rows.map((row) => String(row.email)),
      )
      // Manager invitations take the same address lock, so this answer holds until commit.
      const competing = await tx.execute(
        sql`SELECT 1 FROM invitation WHERE lower(email) IN (SELECT lower(email) FROM invitation WHERE "organizationId" = ${org} AND "staffParticipationId" = ${participation} AND status IN ('pending', 'expired')) AND "organizationId" <> ${org} AND status = 'pending' AND "expiresAt" > ${clock()} LIMIT 1`,
      )
      if (competing.rows.length)
        throw staffAccountError(
          'other_organization',
          'This address belongs to another Organization',
        )
      const result = await tx.execute(
        sql`UPDATE invitation i SET status = 'pending', "expiresAt" = ${new Date(clock().getTime() + invitationExpiresInMs)} FROM staff_participations p WHERE i."organizationId" = ${org} AND i."staffParticipationId" = ${participation} AND p.id::text = i."staffParticipationId" AND p.organization_id = i."organizationId" AND p.status = 'active' AND p.ended_at IS NULL AND i.status IN ('pending', 'expired') RETURNING i.id, i.email, i."staffParticipationId" AS "staffParticipationId", p.property_id AS "propertyId", p.personal_portal_id AS "portalId", p.display_name AS "displayName", i."inviterId" AS "requestedBy"`,
      )
      if (!result.rows[0])
        throw staffAccountError(
          'participation_not_found',
          'This staff invitation has ended',
        )
      return {
        ...result.rows[0],
        organizationId: org,
        invitationId: result.rows[0].id,
      } as StaffOnboarding
    }),
})
