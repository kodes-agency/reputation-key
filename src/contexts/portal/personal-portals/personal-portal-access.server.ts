import { sql } from 'drizzle-orm'
import type { Tx } from '#/shared/outbox/commit'
import { portalError } from '../domain/errors'

/** Hold the reserved page live through Identity's invitation or staff-link commit. */
export async function requirePublishedPersonalPortal(
  tx: Tx,
  scope: Readonly<{ organizationId: string; propertyId: string; portalId: string }>,
) {
  const page = await tx.execute(sql`
    SELECT id FROM portals
    WHERE organization_id = ${scope.organizationId} AND property_id = ${scope.propertyId}
      AND id = ${scope.portalId} AND kind = 'personal' AND deleted_at IS NULL
      AND publication_state = 'published'
    FOR SHARE
  `)
  if (!page.rows.length) {
    throw portalError(
      'personal_portal_review_required',
      'Review and publish the personal portal before retrying staff setup',
    )
  }
}
