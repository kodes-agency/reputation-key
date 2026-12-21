import type { ReplyDeliveryScope } from './reply-editor-inputs.contracts'
import type { StaffPublicApi } from '#/contexts/identity/public-api'
import type { AuthContext } from '#/shared/domain/auth-context'
import type { PropertyId, ReviewId } from '#/shared/domain/ids'
import { canForContext } from '#/shared/domain/permissions'
import { isPropertyAccessibleForPermission } from '#/shared/domain/property-access'
import type { Review } from '../domain/review-types'
import { reviewError } from '../domain/review-errors'
import type { ReviewRepository } from '../reviews/review-repository.port.server'

export type ReplyAccessDeps = Readonly<{
  reviewRepo: ReviewRepository
  staffPublicApi: StaffPublicApi
}>

export function deliveryForProperty<T extends { appliesTo?: ReplyDeliveryScope }>(
  delivery: T | undefined,
  {
    organizationId,
    propertyId,
  }: Readonly<{ organizationId: string; propertyId: string }>,
): T | undefined {
  return delivery?.appliesTo && !delivery.appliesTo({ organizationId, propertyId })
    ? undefined
    : delivery
}

export function usesReviewedPublication(
  { reviewedPublication }: { reviewedPublication?: boolean | ReplyDeliveryScope },
  { organizationId, propertyId }: Review,
): boolean {
  return typeof reviewedPublication === 'function'
    ? reviewedPublication({ organizationId, propertyId })
    : reviewedPublication === true
}

export function requireReplyManager(ctx: AuthContext): void {
  if (!canForContext(ctx, 'reply.manage')) {
    throw reviewError('unauthorized', 'Only managers and admins can manage replies')
  }
}

export async function assertReplyPropertyAccessible(
  deps: Pick<ReplyAccessDeps, 'staffPublicApi'>,
  ctx: AuthContext,
  propertyId: PropertyId,
): Promise<void> {
  const accessible = await isPropertyAccessibleForPermission(
    (orgId, userId, orgWide) =>
      deps.staffPublicApi.getAccessiblePropertyIds(orgId, userId, orgWide),
    ctx,
    'reply.manage',
    propertyId,
  )
  if (!accessible) {
    throw reviewError('forbidden', 'No access to this property', { propertyId })
  }
}

export async function requireAccessibleReview(
  deps: ReplyAccessDeps,
  ctx: AuthContext,
  reviewId: ReviewId,
): Promise<Review> {
  const review = await deps.reviewRepo.findById(reviewId, ctx.organizationId)
  if (!review) throw reviewError('review_not_found', 'Review not found')
  await assertReplyPropertyAccessible(deps, ctx, review.propertyId)
  return review
}
