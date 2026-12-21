import { and, eq, isNull, or } from 'drizzle-orm'
import type { Tx } from '#/shared/outbox/commit'
import type { Database } from '#/shared/db'
import {
  organizationId,
  propertyId,
  type OrganizationId,
  type PropertyId,
} from '#/shared/domain/ids'
import { properties } from '#/shared/db/schema/property.schema'
import {
  organizationReplyVoices,
  propertyReplyVoices,
  replyTemplateRevisions,
  replyTemplateVisibility,
  replyTemplateWordings,
  replyTemplates,
} from '#/shared/db/schema/reply-library.schema'
import { isReviewTopicV3 } from '#/shared/analysis/review-topic-taxonomy'
import type { ReplyLibraryRef } from './contracts'
import { voiceFromRow } from './reply-voice-storage.server'
import { loadScenarioState } from './scenario-voice-store.server'
import { reviewError } from '../domain/review-errors'
import type {
  ScenarioVoiceAuthority,
  ReplyLibrarySnapshot,
  StoredReplyTemplate,
  StoredReplyTemplateVisibility,
} from './reply-library-repository.port.server'

type TemplateJoined = Readonly<{
  template: typeof replyTemplates.$inferSelect
  revision: typeof replyTemplateRevisions.$inferSelect
  wording: typeof replyTemplateWordings.$inferSelect | null
}>

export function templatesFromRows(
  rows: readonly TemplateJoined[],
): StoredReplyTemplate[] {
  const grouped = new Map<string, StoredReplyTemplate>()
  for (const { template, revision, wording } of rows) {
    if (revision.topic !== null && !isReviewTopicV3(revision.topic)) {
      throw reviewError('invalid_row', 'Reply template has an invalid topic')
    }
    if (revision.reviewKind !== 'text' && revision.reviewKind !== 'rating_only') {
      throw reviewError('invalid_row', 'Reply template has an invalid review kind')
    }
    const current = grouped.get(template.id)
    const mapped =
      current ??
      ({
        id: template.id,
        organizationId: organizationId(template.organizationId),
        propertyId: template.propertyId === null ? null : propertyId(template.propertyId),
        builtinKey: template.builtinKey,
        basedOnTemplateId: template.basedOnTemplateId,
        basedOnBuiltinVersion: template.basedOnBuiltinVersion,
        revisionId: revision.id,
        revision: revision.number,
        revisionCreatedAt: revision.createdAt,
        title: revision.title,
        starsMin: revision.starsMin,
        starsMax: revision.starsMax,
        reviewKind: revision.reviewKind,
        topic: revision.topic,
        wordings: [],
      } satisfies StoredReplyTemplate)
    if (wording !== null) {
      ;(mapped.wordings as { key: string; languageGroup: string; body: string }[]).push({
        key: wording.wordingKey,
        languageGroup: wording.languageGroup,
        body: wording.body,
      })
    }
    grouped.set(template.id, mapped)
  }
  return [...grouped.values()]
}

async function loadTemplates(
  db: Pick<Database, 'select'>,
  orgId: OrganizationId,
  propId: PropertyId,
): Promise<StoredReplyTemplate[]> {
  const rows = await db
    .select({
      template: replyTemplates,
      revision: replyTemplateRevisions,
      wording: replyTemplateWordings,
    })
    .from(replyTemplates)
    .innerJoin(
      replyTemplateRevisions,
      and(
        eq(replyTemplateRevisions.id, replyTemplates.currentRevisionId),
        eq(replyTemplateRevisions.templateId, replyTemplates.id),
      ),
    )
    .leftJoin(
      replyTemplateWordings,
      eq(replyTemplateWordings.revisionId, replyTemplateRevisions.id),
    )
    .where(
      and(
        eq(replyTemplates.organizationId, orgId),
        isNull(replyTemplates.archivedAt),
        or(isNull(replyTemplates.propertyId), eq(replyTemplates.propertyId, propId)),
      ),
    )
  return templatesFromRows(rows)
}

export async function readLibrarySnapshot(
  db: Pick<Database, 'select'>,
  orgId: OrganizationId,
  propId: PropertyId,
  authority?: ScenarioVoiceAuthority,
  tx?: Tx,
) {
  const [property] = await db
    .select({
      name: properties.name,
      sourceEpoch: properties.sourceEpoch,
      defaultReplyLanguage: properties.defaultReplyLanguage,
    })
    .from(properties)
    .where(
      and(
        eq(properties.organizationId, orgId),
        eq(properties.id, propId),
        isNull(properties.deletedAt),
        eq(properties.lifecycleState, 'active'),
      ),
    )
    .limit(1)
  if (!property) return null
  const readAccount = db
    .select()
    .from(organizationReplyVoices)
    .where(eq(organizationReplyVoices.organizationId, orgId))
    .limit(1)
  const readProperty = db
    .select()
    .from(propertyReplyVoices)
    .where(
      and(
        eq(propertyReplyVoices.organizationId, orgId),
        eq(propertyReplyVoices.propertyId, propId),
      ),
    )
    .limit(1)
  const readVisibility = db
    .select()
    .from(replyTemplateVisibility)
    .where(
      and(
        eq(replyTemplateVisibility.organizationId, orgId),
        or(
          isNull(replyTemplateVisibility.propertyId),
          eq(replyTemplateVisibility.propertyId, propId),
        ),
      ),
    )
  // A settings snapshot uses one repeatable-read connection. A single
  // PostgreSQL client cannot run the four reads concurrently.
  const [[accountVoice], [propertyVoice], templates, visibilityRows] = tx
    ? ([
        await readAccount,
        await readProperty,
        await loadTemplates(db, orgId, propId),
        await readVisibility,
      ] as const)
    : await Promise.all([
        readAccount,
        readProperty,
        loadTemplates(db, orgId, propId),
        readVisibility,
      ])
  const brand = tx && authority ? await authority.readBrand(orgId, propId, tx) : null
  const visibility: StoredReplyTemplateVisibility[] = visibilityRows.map((row) => ({
    propertyId: row.propertyId === null ? null : propertyId(row.propertyId),
    ref: (row.builtinKey
      ? `builtin:${row.builtinKey}`
      : `template:${row.templateId}`) as ReplyLibraryRef,
  }))
  return {
    propertyName: brand?.displayName ?? property.name,
    sourceEpoch: property.sourceEpoch,
    ...(tx
      ? {
          scenarioState: await loadScenarioState(tx, orgId, propId, propertyVoice, false),
        }
      : {}),
    defaultReplyLanguage: property.defaultReplyLanguage,
    accountVoice: accountVoice ? voiceFromRow(accountVoice, null) : null,
    propertyVoice: propertyVoice ? voiceFromRow(propertyVoice, propId) : null,
    accountTemplates: templates.filter(({ propertyId: id }) => id === null),
    propertyTemplates: templates.filter(({ propertyId: id }) => id !== null),
    visibility,
  } satisfies ReplyLibrarySnapshot
}
