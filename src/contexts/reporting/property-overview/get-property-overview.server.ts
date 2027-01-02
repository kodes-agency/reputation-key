import type { AttentionSignalsPort } from './attention-signals.port.server'
import type {
  AttentionSignals,
  AwaitingReply,
  DashboardData,
} from '../domain/dashboard-types'
import { readDashboard, type ReadDashboardInput } from './read-dashboard.server'
import type { DashboardRepository } from './dashboard-repository.port.server'
import type { InboxPublicApi } from '#/contexts/reputation/public-api'
import { mayUsePermissionsOnProperties } from '#/shared/domain/property-access'
import type { AuthContext } from '#/shared/domain/auth-context'
import {
  requirePropertyOverviewAccess,
  type DashboardPropertyAccess,
} from './dashboard-property-access.server'
import type { ReadGoogleNumbers } from './google-numbers-read.server'
import type { GoogleNumbersView } from '../domain/google-numbers'

export type PropertyOverviewData = Readonly<{
  dashboard: DashboardData
  signals: AttentionSignals
  /**
   * Google's own rating and review count (decision 16): the Rating tile's
   * headline, never RepKey's average. They have no window, so only the
   * all-time read carries them: null on a windowed read, and when Google never
   * sent numbers for the Property's current binding.
   */
  google: GoogleNumbersView | null
  /**
   * The reviews that have waited longest for a reply, the first of the Inbox's
   * "Needs reply" list. They have no window either: null on a windowed read, and
   * for a reader who may not open the Inbox.
   */
  awaitingReply: readonly AwaitingReply[] | null
}>

const AWAITING_REPLY_ROWS = 3

/** The one range whose read carries what has no window (the Overview reads two). */
const ALL_TIME = 'all'

export type GetPropertyOverviewInput = ReadDashboardInput

export type GetPropertyOverview = (
  input: GetPropertyOverviewInput,
  ctx: AuthContext,
) => Promise<PropertyOverviewData>

type GetPropertyOverviewDeps = Readonly<{
  repo: DashboardRepository
  propertyAccess: DashboardPropertyAccess
  attention: AttentionSignalsPort
  /**
   * The Google target counts, and the list that gives the reviews waiting for a
   * reply and names the one open escalated item.
   */
  inbox: Pick<InboxPublicApi, 'getGoogleReviewTargetCountsByProperty' | 'getInboxItems'>
  clock: () => Date
  googleNumbers: ReadGoogleNumbers
}>

type InboxListDeps = Pick<GetPropertyOverviewDeps, 'inbox' | 'propertyAccess'>

/**
 * Rows of the reader's own Inbox list. The list refuses a reader with no Inbox
 * access; the overview is still theirs to read, so they get null and no list.
 */
async function readInboxRows(
  deps: InboxListDeps,
  input: GetPropertyOverviewInput,
  ctx: AuthContext,
  list: Parameters<InboxPublicApi['getInboxItems']>[0],
) {
  const mayReadInbox = await mayUsePermissionsOnProperties(
    deps.propertyAccess,
    ctx,
    ['inbox.read'],
    { organizationId: input.organizationId, propertyIds: [input.propertyId] },
  )
  if (!mayReadInbox) return null
  return (await deps.inbox.getInboxItems(list, ctx)).items
}

/**
 * The one open escalated item as the reader's own Inbox list shows it, so a
 * private message stays unnamed for a reader who may not read it.
 */
async function readOpenEscalation(
  deps: InboxListDeps,
  input: GetPropertyOverviewInput,
  ctx: AuthContext,
): Promise<AttentionSignals['escalatedItem']> {
  const rows = await readInboxRows(deps, input, ctx, {
    filters: { propertyId: input.propertyId, status: 'open', isEscalated: true },
    limit: 1,
  })
  const item = rows?.[0]
  if (!item) return null
  return { inboxItemId: item.id, rating: item.rating, escalatedAt: item.escalatedAt }
}

async function readAwaitingReply(
  deps: InboxListDeps,
  input: GetPropertyOverviewInput,
  ctx: AuthContext,
): Promise<PropertyOverviewData['awaitingReply']> {
  const rows = await readInboxRows(deps, input, ctx, {
    queue: 'reply',
    filters: { propertyId: input.propertyId, sort: 'oldest' },
    limit: AWAITING_REPLY_ROWS,
  })
  if (rows === null) return null
  return rows.map((item) => ({
    inboxItemId: item.id,
    rating: item.rating,
    reviewerName: item.reviewerName,
    snippet: item.snippet,
    contentAvailability: item.contentAvailability ?? 'unavailable',
    reviewedAt: item.sourceDate,
  }))
}

export const getPropertyOverview =
  (deps: GetPropertyOverviewDeps): GetPropertyOverview =>
  async (input, ctx) => {
    // Before the parallel reads: the attention counts are read beside the
    // dashboard, so its own authorize step would not stop them. They also ask
    // more than the dashboard does (`dashboard.fleet_read`).
    await requirePropertyOverviewAccess(deps.propertyAccess, ctx, {
      organizationId: input.organizationId,
      propertyIds: [input.propertyId],
    })
    const now = deps.clock()
    const isAllTime = input.timeRange === ALL_TIME
    const [dashboard, counts, targetCounts, google, awaitingReply] = await Promise.all([
      readDashboard(deps.repo, input, ctx),
      deps.attention.getAttentionCounts(input.organizationId, input.propertyId),
      deps.inbox.getGoogleReviewTargetCountsByProperty({
        organizationId: input.organizationId,
        propertyIds: [input.propertyId],
        now,
      }),
      isAllTime ? deps.googleNumbers(input.organizationId, input.propertyId, now) : null,
      isAllTime ? readAwaitingReply(deps, input, ctx) : null,
    ])

    const { privateFeedback, ...generalCounts } = counts
    const [mayShowFeedback, escalatedItem] = await Promise.all([
      privateFeedback !== undefined &&
        isAllTime &&
        mayUsePermissionsOnProperties(
          deps.propertyAccess,
          ctx,
          ['inbox.read', 'feedback.read'],
          { organizationId: input.organizationId, propertyIds: [input.propertyId] },
        ),
      isAllTime && counts.escalated === 1 ? readOpenEscalation(deps, input, ctx) : null,
    ])
    const targets = targetCounts.get(input.propertyId)
    return {
      dashboard,
      google,
      awaitingReply,
      signals: {
        ...generalCounts,
        ...(mayShowFeedback && { privateFeedback }),
        overdue: targets?.overdueCount ?? 0,
        oldestOverdueItemId: targets?.oldestOverdueItemId ?? null,
        escalatedItem,
      },
    }
  }
