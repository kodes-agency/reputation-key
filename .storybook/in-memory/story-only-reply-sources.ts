// Story-only review sources for the reply input fence. Browser-safe: type-only
// port imports, no database and no crypto.
//
// One explicit synthetic source per Organization, Property and Review, shared
// by the detail snippet read and the metadata read, so the words, translation,
// rating and availability a story shows are bound to stable metadata: a fixed
// version UUID, revision, binding and expiry on the container clock. Nothing is
// derived from the queue row and no read ever mints a version. A review with
// no seeded source keeps the canned display and gets no version; a removed,
// expired or wrong-scope source answers unavailable.
import type {
  ReadReplyDetailInputs,
  ReplyDetailInputs,
} from '#/contexts/reputation/reviews/reply-detail-inputs.port.server'
import type { InboxItem, InboxItemDetail } from '#/contexts/reputation/domain/inbox-types'
import type { OrganizationId, PropertyId, ReviewId } from '#/shared/domain/ids'

export type StoryReplySource = Readonly<{
  organizationId: OrganizationId
  propertyId: PropertyId
  reviewId: ReviewId
  /** The guest's own words; null for a rating-only review. */
  original: string | null
  translation: string | null
  rating: number
  /** Fixed per seeded source: a new value means new words. */
  replyInputVersion: string
  sourceEpoch: number
  sourceRevision: number
  sourceBinding: string
  contentExpiresAt: Date
}>

type SourceScope = Pick<StoryReplySource, 'organizationId' | 'propertyId' | 'reviewId'>

export type StoryReviewSnippet = Pick<
  InboxItemDetail,
  'reviewText' | 'reviewTranslatedText' | 'reviewContentStatus' | 'reviewRating'
>

export type StoryReplySourceRead = 'inputs' | 'snippet'

export type StoryReplySources = Readonly<{
  /** Seed or replace the one source for its exact scope. */
  put: (source: StoryReplySource) => void
  /** Delete the source: its review reads `not_found` until it is put again. */
  remove: (scope: SourceScope) => void
  readReplyDetailInputs: ReadReplyDetailInputs
  /** The seeded snippet for a review item, or null to keep the canned display. */
  snippetFor: (item: InboxItem) => StoryReviewSnippet | null
  /** Called after each read has its answer, so a test can change the source between reads. */
  onRead: (listener: ((read: StoryReplySourceRead) => void) | null) => void
}>

const keyOf = (scope: SourceScope): string =>
  JSON.stringify([scope.organizationId, scope.propertyId, scope.reviewId])

const UNAVAILABLE: ReplyDetailInputs = Object.freeze({ status: 'unavailable' })

export function createStoryReplySources(clock: () => Date): StoryReplySources {
  const sources = new Map<string, StoryReplySource | 'deleted'>()
  let listener: ((read: StoryReplySourceRead) => void) | null = null

  const isLive = (source: StoryReplySource): boolean =>
    source.contentExpiresAt.getTime() > clock().getTime()

  const inputsFor = (scope: SourceScope): ReplyDetailInputs => {
    const source = sources.get(keyOf(scope))
    if (!source || source === 'deleted' || !isLive(source)) return UNAVAILABLE
    return Object.freeze({
      status: 'eligible',
      organizationId: source.organizationId,
      propertyId: source.propertyId,
      reviewId: source.reviewId,
      sourceBinding: source.sourceBinding,
      sourceEpoch: source.sourceEpoch,
      sourceRevision: source.sourceRevision,
      contentExpiresAtEpochMillis: source.contentExpiresAt.getTime(),
      replyInputVersion: source.replyInputVersion,
    })
  }

  const snippetOf = (item: InboxItem): StoryReviewSnippet | null => {
    const source = sources.get(
      keyOf({
        organizationId: item.organizationId,
        propertyId: item.propertyId,
        reviewId: item.sourceId as ReviewId,
      }),
    )
    if (source === undefined) return null
    if (source === 'deleted' || !isLive(source)) {
      return {
        reviewText: null,
        reviewTranslatedText: null,
        reviewContentStatus: source === 'deleted' ? 'not_found' : 'expired',
        reviewRating: null,
      }
    }
    return {
      reviewText: source.original,
      reviewTranslatedText: source.translation,
      reviewContentStatus: 'available',
      reviewRating: source.rating,
    }
  }

  return {
    put: (source) => {
      sources.set(keyOf(source), Object.freeze({ ...source }))
    },
    remove: (scope) => {
      sources.set(keyOf(scope), 'deleted')
    },
    readReplyDetailInputs: async (request) => {
      const answer = inputsFor(request)
      listener?.('inputs')
      return answer
    },
    snippetFor: (item) => {
      if (item.sourceType !== 'review') return null
      const snippet = snippetOf(item)
      listener?.('snippet')
      return snippet
    },
    onRead: (next) => {
      listener = next
    },
  }
}
