import { and, eq } from 'drizzle-orm'
import { aiOperations as operations } from '#/shared/db/schema'
import type { OrganizationId, PropertyId, ReviewId } from '#/shared/domain/ids'

/** Always resolve an operation chain under the review's own tenant. */
export function draftReviewScope(
  scope: Readonly<{
    organizationId: OrganizationId
    propertyId: PropertyId
    reviewId: ReviewId
  }>,
) {
  return and(
    eq(operations.organizationId, scope.organizationId),
    eq(operations.propertyId, scope.propertyId),
    eq(operations.reviewId, scope.reviewId),
  )
}
