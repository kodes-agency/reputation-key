import { and, asc, eq, isNull, sql } from 'drizzle-orm'
import { properties } from '#/shared/db/schema/property.schema'
import {
  organizationReplyVoices,
  propertyReplyVoices as local,
} from '#/shared/db/schema/reply-library.schema'
import type { OrganizationId } from '#/shared/domain/ids'
import { sha256Hex } from '#/shared/domain/sha256'
import type { Tx } from '#/shared/outbox/commit'
import { BUILTIN_REPLY_VOICE, resolveVoice } from '#/shared/reply-library/reply-voice'
import { accountVoiceFields, type AccountReplyVoice } from './contracts'
import { voiceFromRow } from './reply-voice-storage.server'

// One tenant-scoped query, including properties with no voice row. Select
// only the override mask and language keys. No directory, local wording,
// contact or signer values are needed to explain what follows the defaults.
export async function voiceProperties(
  tx: Tx,
  organizationId: OrganizationId,
  lock = false,
) {
  const query = tx
    .select({
      id: properties.id,
      name: properties.name,
      version: local.version,
      overrides: local.overriddenFields,
      languages: sql<
        string[]
      >`array(select jsonb_object_keys(${local.localized}) order by 1)`,
    })
    .from(properties)
    .leftJoin(
      local,
      and(
        eq(local.organizationId, properties.organizationId),
        eq(local.propertyId, properties.id),
      ),
    )
    .where(
      and(
        eq(properties.organizationId, organizationId),
        eq(properties.lifecycleState, 'active'),
        isNull(properties.deletedAt),
      ),
    )
    .orderBy(asc(properties.id))
  const rows = await (lock ? query.for('share', { of: properties }) : query)
  return {
    propertiesRevision: sha256Hex(JSON.stringify([organizationId, rows])),
    properties: rows.map(({ id, name, overrides, languages }) => ({
      id,
      name,
      fields: accountVoiceFields.filter((field) => overrides?.includes(field)),
      languages,
    })),
  }
}

export async function readAccountVoice(
  tx: Tx,
  organizationId: OrganizationId,
): Promise<AccountReplyVoice> {
  const [row] = await tx
    .select()
    .from(organizationReplyVoices)
    .where(eq(organizationReplyVoices.organizationId, organizationId))
    .limit(1)
  const stored = row ? voiceFromRow(row, null) : null
  const style = stored && {
    ...stored,
    overriddenFields: accountVoiceFields.filter((field) =>
      stored.overriddenFields.includes(field),
    ),
  }
  return {
    ...(await voiceProperties(tx, organizationId)),
    version: stored?.version ?? 0,
    voice: resolveVoice(BUILTIN_REPLY_VOICE, style, null),
  }
}
