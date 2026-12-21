import { and, eq, isNull, sql } from 'drizzle-orm'
import { organization } from '#/shared/db/schema/auth'
import { properties } from '#/shared/db/schema/property.schema'
import { reviews } from '#/shared/db/schema/review.schema'
import { reviewSourceContents as contents } from '#/shared/db/schema/review-source-content.schema'
import { reviewContentJoin } from '#/shared/db/review-content-join'
import type { OrganizationId } from '#/shared/domain/ids'
import type { Tx } from '#/shared/outbox/commit'
import type { DraftWriteGuard } from '../replies/reply-repository.port.server'
import { reviewError } from '../domain/review-errors'
import { readLibrarySnapshot } from './reply-library-snapshot.server'
import type {
  ReplyLibraryRepository,
  ScenarioVoiceAuthority,
} from './reply-library-repository.port.server'

/** Same parent as voice changes, including when a new override has no row yet. */
export async function lockTemplateOwner(tx: Tx, org: OrganizationId) {
  const [owner] = await tx
    .select({ id: organization.id })
    .from(organization)
    .where(eq(organization.id, org))
    .for('no key update')
  if (!owner) throw reviewError('forbidden', 'This account is unavailable.')
}

const changed = () =>
  reviewError(
    'invalid_input',
    'The review or template changed. Preview the wording again.',
  )

/**
 * The two checks run in the draft transaction. Always take the parent before
 * the property and before the normal Review → Reply locks. This prevents a
 * reset or an inserted override between the last check and the guarded write.
 */
export function guardTemplateLoad(
  { actor, review, validate }: Parameters<ReplyLibraryRepository['templateLoadGuard']>[0],
  authority: ScenarioVoiceAuthority | undefined,
  clock: () => Date,
): DraftWriteGuard {
  return async (tx) => {
    const { organizationId, propertyId } = actor
    if (
      !authority ||
      review.organizationId !== organizationId ||
      review.propertyId !== propertyId
    )
      throw changed()
    const [tenant] = await tx
      .select({ id: organization.id })
      .from(organization)
      .where(eq(organization.id, organizationId))
      .for('share')
    if (!tenant) throw changed()
    const [property] = await tx
      .select({ epoch: properties.sourceEpoch })
      .from(properties)
      .where(
        and(
          eq(properties.organizationId, organizationId),
          eq(properties.id, propertyId),
          eq(properties.lifecycleState, 'active'),
          isNull(properties.deletedAt),
        ),
      )
      .for('share')
    if (!property || property.epoch !== review.sourceEpoch) throw changed()
    if (!(await authority.authorize(tx, actor, clock(), 'reply.manage')))
      throw reviewError('forbidden', 'Your access to this reply changed.')
    const snapshot = await readLibrarySnapshot(
      tx,
      organizationId,
      propertyId,
      authority,
      tx,
    )
    if (!snapshot) throw changed()
    return async () => {
      const [current] = await tx
        .select({
          rating: contents.rating,
          text: contents.text,
          translated: sql<boolean>`coalesce(btrim(${contents.translatedText}), '') <> ''`,
          name: contents.reviewerName,
          language: contents.languageCode,
          digest: contents.aiSourceDigest,
          end: contents.contentExpiresAt,
        })
        .from(reviews)
        .innerJoin(contents, reviewContentJoin)
        .where(
          and(
            eq(reviews.id, review.id),
            eq(reviews.organizationId, organizationId),
            eq(reviews.propertyId, propertyId),
            eq(reviews.sourceContentState, 'active'),
            eq(reviews.sourceEpoch, review.sourceEpoch),
            eq(reviews.sourceRevision, review.sourceRevision),
            eq(contents.sourceEpoch, review.sourceEpoch),
            eq(contents.sourceRevision, review.sourceRevision),
          ),
        )
        .for('share')
      const at = clock()
      if (
        !current ||
        !current.end ||
        current.end <= at ||
        current.rating !== review.rating ||
        current.text !== review.text ||
        current.translated !== Boolean(review.translatedText?.trim()) ||
        current.name !== review.reviewerName ||
        current.language !== review.languageCode ||
        current.digest !== review.aiSourceDigest ||
        !validate(snapshot, at)
      )
        throw changed()
    }
  }
}
