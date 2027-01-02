// Inbox context — one queue, counted per property.
//
// Properties are the Inbox's second axis: the queue rail says what the work is,
// the property section says whose it is. Its counts belong to the queue the
// viewer is in, not to the property on screen, so they are read across every
// property the viewer can see and do not narrow when the scope does.

import type { AuthContext } from '#/shared/domain/auth-context'
import { canForContext } from '#/shared/domain/permissions'
import type { StaffPublicApi } from '#/contexts/identity/public-api'
import { inboxError } from '../domain/inbox-errors'
import {
  findScopeReplyStages,
  NO_REPLY_STAGES,
  resolveInboxCountScope,
} from './inbox-count-scope.server'
import {
  queueToFilters,
  REPLY_STAGE_QUEUES,
  STAGE_ONLY_QUEUES,
  type InboxQueue,
} from './inbox-queues.contracts'
import type { InboxRepository } from './inbox-repository.port.server'
import type { ReplyLookupPort } from './reply-lookup.port.server'

export type InboxPropertyCounts = Readonly<{
  queue: InboxQueue
  /** The queue across every visible property — the "All properties" count. */
  total: number
  /** Keyed by property id. A property with nothing in the queue is absent. */
  byProperty: Readonly<Record<string, number>>
  /**
   * Whether the count was decided with reply stages, as in the queue counts. False
   * makes `reply` and `older` every open Review on their side, replied to or not. A
   * queue that depends on no reply never asks, so for it this says only what the
   * viewer's role allows.
   */
  replyStages: boolean
}>

export type GetInboxPropertyCountsInput = Readonly<{
  queue: InboxQueue
  /**
   * Trusted boundary decision, as for the queue counts: false means reply stages
   * are unavailable, so the reply queue and Older hold every open Review between
   * them and the stage queues are refused.
   */
  replyQueuesEnabled?: boolean
}>

export type GetInboxPropertyCountsDeps = Readonly<{
  repo: InboxRepository
  staffPublicApi: StaffPublicApi
  replyLookup: ReplyLookupPort
}>

export type GetInboxPropertyCounts = (
  input: GetInboxPropertyCountsInput,
  ctx: AuthContext,
) => Promise<InboxPropertyCounts>

export const getInboxPropertyCounts =
  (deps: GetInboxPropertyCountsDeps): GetInboxPropertyCounts =>
  async ({ queue, replyQueuesEnabled }, ctx) => {
    const canManageReplies =
      replyQueuesEnabled !== false && canForContext(ctx, 'reply.manage')
    // Refused before any read, with the list's own error for the same queue:
    // `reply` and `older` survive without stages, as every open Review on their side.
    if (STAGE_ONLY_QUEUES.has(queue) && !canManageReplies) {
      throw inboxError('forbidden', 'Reply queues require reply.manage')
    }

    const scope = await resolveInboxCountScope(deps.staffPublicApi, ctx)
    if (scope === null) {
      return { queue, total: 0, byProperty: {}, replyStages: canManageReplies }
    }

    const replyStages =
      canManageReplies && REPLY_STAGE_QUEUES.has(queue)
        ? await findScopeReplyStages(deps.replyLookup, ctx, scope)
        : NO_REPLY_STAGES
    const rows = await deps.repo.countFilteredByProperty(
      {
        ...queueToFilters(queue, {
          viewerId: ctx.userId,
          canManageReplies,
          replyStages,
        }),
        propertyIds: scope.propertyIds,
        sourceScopes: scope.sourceScopes,
      },
      ctx.organizationId,
    )

    return {
      queue,
      total: rows.reduce((sum, row) => sum + row.count, 0),
      byProperty: Object.fromEntries(rows.map((row) => [row.propertyId, row.count])),
      replyStages: canManageReplies,
    }
  }
