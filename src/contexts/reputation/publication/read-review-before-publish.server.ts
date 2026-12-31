import type { LoggerPort } from '#/shared/domain/logger.port'
import {
  executorErrorToReviewApiError,
  isProviderCallFailure,
  isReplyPreReadRefusal,
} from '../sync/google-review-api-error.server'
import { withReauthorizationCause } from './reauthorization-cause.server'
import type { GoogleConnectionId, OrganizationId, PropertyId } from '#/shared/domain/ids'
import { sha256Hex } from '#/shared/domain/sha256'
import {
  PRIORITY_REVIEW_READ,
  type GoogleConnectionStatusPort,
  type GoogleReviewApiPort,
} from '../sync/google-review-api.port.server'
import type { PropertySourceEpochPort } from '../sync/property-source-epoch.port.server'
import type { ReviewProviderObservationWriter } from '../sync/sync-reviews.port.server'
import type { ReviewProviderSubjectSightings } from '../sync/review-provider-subject-link.port.server'
import type { ReviewProviderSubjectKeyService } from '../sync/provider-subject-keyring.server'
import { persistGoogleReviewObservation } from '../sync/persist-google-review-observation.server'

export type ReadReviewBeforePublishInput = Readonly<{
  organizationId: OrganizationId
  propertyId: PropertyId
  connectionId: GoogleConnectionId
  sourceEpoch: number
  locationName: string
  reviewName: string
  /** Identifies one read (reply, cycle and job attempt); replaying it is idempotent. */
  readKey: string
}>

export type ReadReviewBeforePublishResult =
  /** Google's answer is recorded: the Reply's head is now what Google shows. */
  | Readonly<{ status: 'recorded' }>
  /** A newer read overtook this one and disagreed about the Google reply. */
  | Readonly<{ status: 'reply_conflict' }>
  /** Google shows a reply RepKey cannot read. The review is recorded; the reply
   * is not, because recording it would say "no reply". */
  | Readonly<{ status: 'reply_unreadable' }>
  | Readonly<{ status: 'review_missing' }>
  /** The Property moved on (archive, relink) while the read was being made. */
  | Readonly<{ status: 'obsolete' }>

export type ReadReviewBeforePublishDeps = Readonly<{
  googleReviewApi: GoogleReviewApiPort
  connectionStatus: GoogleConnectionStatusPort
  logger: Pick<LoggerPort, 'warn'>
  propertySourceEpoch: PropertySourceEpochPort
  observationWriter: ReviewProviderObservationWriter
  subjectKeyService: ReviewProviderSubjectKeyService
  subjectSightings: ReviewProviderSubjectSightings
}>

/**
 * The read, with a provider failure turned into the Review error the publish
 * job classifies. A read refused before it reached Google while its connection
 * waits for a reconnect is the reconnect case, as it is for the write.
 */
async function getReview(
  deps: ReadReviewBeforePublishDeps,
  input: ReadReviewBeforePublishInput,
): Promise<Awaited<ReturnType<GoogleReviewApiPort['getReview']>>> {
  try {
    return await deps.googleReviewApi.getReview({
      organizationId: input.organizationId,
      propertyId: input.propertyId,
      connectionId: input.connectionId,
      sourceEpoch: input.sourceEpoch,
      locationName: input.locationName,
      reviewName: input.reviewName,
      forReplyPublication: true,
      lane: PRIORITY_REVIEW_READ,
    })
  } catch (error) {
    if (!isProviderCallFailure(error)) throw error
    const translated = executorErrorToReviewApiError(error)
    throw isReplyPreReadRefusal(error)
      ? await withReauthorizationCause(deps, input, translated)
      : translated
  }
}

/**
 * One `reviews.get` of the review a Reply is about to be published on, recorded
 * through the writer sync and push use. A `reviews.reply` write is an upsert
 * with no precondition, so this read is the only thing that lets RepKey see an
 * answer someone wrote on Google since its last sync. The claim checks the
 * head revision. Report a conflicting read even when the head did not move.
 *
 * Throws when the read or the recording fails; the caller classifies it.
 */
export const readReviewBeforePublish =
  (deps: ReadReviewBeforePublishDeps) =>
  async (input: ReadReviewBeforePublishInput): Promise<ReadReviewBeforePublishResult> => {
    const sourceIsCurrent = async (): Promise<boolean> => {
      const scope = await deps.propertySourceEpoch.getSourceEpoch(
        input.organizationId,
        input.propertyId,
      )
      return scope !== null && scope.sourceEpoch === input.sourceEpoch
    }
    if (!(await sourceIsCurrent())) return { status: 'obsolete' }

    const providerResult = await getReview(deps, input)
    const found =
      providerResult.status === 'found'
        ? {
            review: providerResult.review,
            replyReadGeneration:
              await deps.observationWriter.allocateReplyReadGeneration(),
          }
        : null
    if (!(await sourceIsCurrent())) return { status: 'obsolete' }
    if (!found) return { status: 'review_missing' }

    const persisted = await persistGoogleReviewObservation(deps, {
      organizationId: input.organizationId,
      propertyId: input.propertyId,
      connectionId: input.connectionId,
      sourceEpoch: input.sourceEpoch,
      locationName: input.locationName,
      ...found,
      forReplyPublication: true,
      observationKey: sha256Hex(
        ['repkey-prepublish-review-read-v1', input.readKey, input.reviewName].join('\0'),
      ),
      firstSeenVia: 'demand',
    })
    if (persisted.replyConflict) return { status: 'reply_conflict' }
    return found.review.replyUnreadable === true
      ? { status: 'reply_unreadable' }
      : { status: 'recorded' }
  }

export type ReadReviewBeforePublish = ReturnType<typeof readReviewBeforePublish>
