import { and, eq } from 'drizzle-orm'
import type { Database } from '#/shared/db'
import { propertyPortalBrandProfiles } from '#/shared/db/schema/portal.schema'
import { unbrand } from '#/shared/domain/ids'
import {
  aiReplyBrandProfile,
  digestAiReplyBrandDisplayName,
} from '#/shared/reply/ai-reply-brand-profile.server'
import type { AiReplyBrandProfile } from '#/shared/reply/ai-reply-brand-profile'
import type { OrganizationId, PropertyId } from '#/shared/domain/ids'
import type { Tx } from '#/shared/outbox/commit'

function parsedProfile(
  row:
    | Readonly<{
        displayName: string
        version: number
      }>
    | undefined,
) {
  if (!row) return null
  try {
    return aiReplyBrandProfile(row)
  } catch (error) {
    if (error instanceof TypeError) return null
    throw error
  }
}

export const createPortalAiReplyBrandProfileAuthority = (db: Database) => ({
  async readCurrentAiReplyBrandProfile(
    organizationId: OrganizationId,
    propertyId: PropertyId,
    tx?: Tx,
  ): Promise<AiReplyBrandProfile | null> {
    const query = (tx ?? db)
      .select({
        displayName: propertyPortalBrandProfiles.displayName,
        version: propertyPortalBrandProfiles.version,
      })
      .from(propertyPortalBrandProfiles)
      .where(
        and(
          eq(propertyPortalBrandProfiles.organizationId, unbrand(organizationId)),
          eq(propertyPortalBrandProfiles.propertyId, unbrand(propertyId)),
        ),
      )
      .limit(1)
    const [row] = await (tx ? query.for('share') : query)
    return parsedProfile(row)
  },

  async isCurrentAiReplyBrandProfile(
    tx: Tx,
    input: Readonly<{
      organizationId: OrganizationId
      propertyId: PropertyId
      version: number
      displayNameDigest: string
    }>,
  ): Promise<boolean> {
    if (
      !Number.isSafeInteger(input.version) ||
      input.version < 1 ||
      !/^[0-9a-f]{64}$/.test(input.displayNameDigest)
    ) {
      return false
    }
    const [row] = await tx
      .select({
        displayName: propertyPortalBrandProfiles.displayName,
        version: propertyPortalBrandProfiles.version,
      })
      .from(propertyPortalBrandProfiles)
      .where(
        and(
          eq(propertyPortalBrandProfiles.organizationId, unbrand(input.organizationId)),
          eq(propertyPortalBrandProfiles.propertyId, unbrand(input.propertyId)),
        ),
      )
      .limit(1)
      .for('share')
    if (!row || row.version !== input.version) return false
    try {
      return digestAiReplyBrandDisplayName(row.displayName) === input.displayNameDigest
    } catch (error) {
      if (error instanceof TypeError) return false
      throw error
    }
  },
})
