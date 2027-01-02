// Builds the full InboxServerFns bundle from an in-memory container, so a
// page-level story can render InboxPageV2 with REAL inbox use-case logic
// (list, folder counts, status transitions) — no DB, no RPC.
//
// Each fn bridges the server-fn contract ({ data } payload + tenant context
// injected from auth headers in the real app) to the real use-case, supplying
// the container's test org/user/role.
//
// server-fn types carry createServerFn metadata the component never reads; the
// double cast bridges that unexpressible brand (same justification as the
// mockServerFn cast in mocks/mock-action.ts).
import { createInboxContainer, inboxTestIds } from './inbox-container'
import {
  getInboxItemsDto,
  getInboxItemDetailDto,
  getInboxNotesDto,
  getInboxItemHistoryDto,
  updateStatusDto,
  escalateInboxItemDto,
  resolveEscalationDto,
  setInboxItemPriorityDto,
  addInboxNoteDto,
  assignInboxItemDto,
  bulkUpdateStatusDto,
  bulkAssignInboxItemsDto,
  stampLastInboxViewDto,
  markFeedbackHandledDto,
  correctFeedbackHandlingOutcomeDto,
} from '#/contexts/reputation/inbox/contracts'
import { sourceDateWindow } from '#/contexts/reputation/inbox/source-date-window.server'
import { propertyId, inboxItemId, userId } from '#/shared/domain/ids'
import type { z } from 'zod/v4'
import type {
  getInboxItemsFn,
  getInboxItemDetailFn,
  getInboxNotesFn,
  getInboxItemHistoryFn,
  getInboxQueueCountsFn,
  getInboxPropertyCountsFn,
  stampLastInboxViewFn,
  updateInboxStatusFn,
  escalateInboxItemFn,
  resolveEscalationFn,
  setInboxItemPriorityFn,
  addInboxNoteFn,
  assignInboxItemFn,
  bulkUpdateInboxStatusFn,
  bulkAssignInboxItemsFn,
  markFeedbackHandledFn,
  correctFeedbackHandlingOutcomeFn,
} from '#/contexts/reputation/server/inbox'
import type { InboxServerFns } from '#/contexts/reputation/inbox/ui/page/types'
import type { InboxQueue } from '#/contexts/reputation/public-api'
import type { AuthContext } from '#/shared/domain/auth-context'

type InboxContainer = ReturnType<typeof createInboxContainer>

/**
 * The page's `btoa(JSON.stringify(cursor))`. The server's decoder is not used: it
 * needs Node's Buffer and ids that are UUIDs, which story ids are not.
 */
function readCursor(encoded: string) {
  const { sourceDate, id } = JSON.parse(atob(encoded)) as Record<
    'sourceDate' | 'id',
    string
  >
  return { sourceDate: new Date(sourceDate), id: inboxItemId(id) }
}

export function makeInboxFns(container: InboxContainer): InboxServerFns {
  const { ORG, USER, role } = inboxTestIds
  const ctx = { organizationId: ORG, userId: USER, role } as AuthContext

  return {
    getInboxItems: (async ({ data }: { data: z.infer<typeof getInboxItemsDto> }) => {
      // No Property here has a timezone, so the days of the address are read in UTC.
      const days = sourceDateWindow({
        since: data.since,
        until: data.until,
        timezone: null,
      })
      return container.inboxPublicApi.getInboxItems(
        {
          queue: data.queue,
          filters: {
            propertyId: data.propertyId ? propertyId(data.propertyId) : undefined,
            status: data.status,
            isEscalated: data.isEscalated,
            sourceType: data.sourceType,
            platform: data.platform,
            ratingMin: data.ratingMin,
            ratingMax: data.ratingMax,
            attention: data.attention
              ? Array.isArray(data.attention)
                ? data.attention
                : [data.attention]
              : undefined,
            aspect: data.aspect
              ? Array.isArray(data.aspect)
                ? data.aspect
                : [data.aspect]
              : undefined,
            polarity: data.polarity
              ? Array.isArray(data.polarity)
                ? data.polarity
                : [data.polarity]
              : undefined,
            q: data.q,
            issueId: data.issue,
            sourceDateFrom: data.sourceDateFrom ?? days.sourceDateFrom,
            sourceDateTo: data.sourceDateTo ?? days.sourceDateTo,
            sort: data.sort,
          },
          limit: data.limit,
          cursor: data.cursor ? readCursor(data.cursor) : undefined,
        },
        ctx,
      )
    }) as unknown as typeof getInboxItemsFn,

    getInboxItemDetail: (async ({
      data,
    }: {
      data: z.infer<typeof getInboxItemDetailDto>
    }) =>
      container.inboxPublicApi.getInboxItemDetail(
        {
          inboxItemId: inboxItemId(data.inboxItemId),
        },
        ctx,
      )) as unknown as typeof getInboxItemDetailFn,

    getInboxNotes: (async ({ data }: { data: z.infer<typeof getInboxNotesDto> }) =>
      container.inboxPublicApi.getInboxNotes(
        {
          inboxItemId: inboxItemId(data.inboxItemId),
        },
        ctx,
      )) as unknown as typeof getInboxNotesFn,

    getInboxItemHistory: (async ({
      data,
    }: {
      data: z.infer<typeof getInboxItemHistoryDto>
    }) =>
      container.inboxPublicApi.getInboxItemHistory(
        {
          inboxItemId: inboxItemId(data.inboxItemId),
        },
        ctx,
      )) as unknown as typeof getInboxItemHistoryFn,

    getInboxQueueCounts: (async ({ data }: { data?: { propertyId?: string } }) =>
      container.inboxPublicApi.getInboxQueueCounts(
        { propertyId: data?.propertyId },
        ctx,
      )) as unknown as typeof getInboxQueueCountsFn,

    getInboxPropertyCounts: (async ({ data }: { data: { queue: InboxQueue } }) =>
      container.inboxPublicApi.getInboxPropertyCounts(
        { queue: data.queue },
        ctx,
      )) as unknown as typeof getInboxPropertyCountsFn,

    stampLastInboxView: (async ({
      data,
    }: {
      data: z.infer<typeof stampLastInboxViewDto>
    }) =>
      container.inboxPublicApi.stampLastInboxView(
        { responseCutoff: data.responseCutoff },
        ctx,
      )) as unknown as typeof stampLastInboxViewFn,

    updateInboxStatus: (async ({ data }: { data: z.infer<typeof updateStatusDto> }) =>
      container.inboxPublicApi.updateInboxStatus(
        {
          inboxItemId: inboxItemId(data.inboxItemId),
          newStatus: data.status,
          expectedCommandRevision: data.expectedCommandRevision,
          reopenReason: data.reopenReason,
          reopenExplanation: data.reopenExplanation,
        },
        ctx,
      )) as unknown as typeof updateInboxStatusFn,

    escalateInboxItem: (async ({
      data,
    }: {
      data: z.infer<typeof escalateInboxItemDto>
    }) =>
      container.inboxPublicApi.escalateInboxItem(
        {
          inboxItemId: inboxItemId(data.inboxItemId),
          expectedCommandRevision: data.expectedCommandRevision,
        },
        ctx,
      )) as unknown as typeof escalateInboxItemFn,

    resolveEscalation: (async ({
      data,
    }: {
      data: z.infer<typeof resolveEscalationDto>
    }) =>
      container.inboxPublicApi.resolveEscalation(
        {
          inboxItemId: inboxItemId(data.inboxItemId),
          expectedCommandRevision: data.expectedCommandRevision,
        },
        ctx,
      )) as unknown as typeof resolveEscalationFn,

    setInboxItemPriority: (async ({
      data,
    }: {
      data: z.infer<typeof setInboxItemPriorityDto>
    }) =>
      container.inboxPublicApi.setInboxItemPriority(
        {
          inboxItemId: inboxItemId(data.inboxItemId),
          expectedCommandRevision: data.expectedCommandRevision,
          expectedPriority: data.expectedPriority,
          priority: data.priority,
        },
        ctx,
      )) as unknown as typeof setInboxItemPriorityFn,

    addInboxNote: (async ({ data }: { data: z.infer<typeof addInboxNoteDto> }) =>
      container.inboxPublicApi.addInboxNote(
        {
          inboxItemId: inboxItemId(data.inboxItemId),
          text: data.text,
          expectedCommandRevision: data.expectedCommandRevision,
        },
        ctx,
      )) as unknown as typeof addInboxNoteFn,

    assignInboxItem: (async ({ data }: { data: z.infer<typeof assignInboxItemDto> }) =>
      container.inboxPublicApi.assignInboxItem(
        {
          inboxItemId: inboxItemId(data.inboxItemId),
          assignedToUserId: data.assignedToUserId ? userId(data.assignedToUserId) : null,
          expectedCommandRevision: data.expectedCommandRevision,
        },
        ctx,
      )) as unknown as typeof assignInboxItemFn,

    bulkUpdateInboxStatus: (async ({
      data,
    }: {
      data: z.infer<typeof bulkUpdateStatusDto>
    }) =>
      container.inboxPublicApi.bulkUpdateInboxStatus(
        {
          items: data.items.map((item) => ({
            inboxItemId: inboxItemId(item.inboxItemId),
            expectedCommandRevision: item.expectedCommandRevision,
          })),
          newStatus: data.status,
          reopenReason: data.reopenReason,
          reopenExplanation: data.reopenExplanation,
        },
        ctx,
      )) as unknown as typeof bulkUpdateInboxStatusFn,

    bulkAssignInboxItems: (async ({
      data,
    }: {
      data: z.infer<typeof bulkAssignInboxItemsDto>
    }) =>
      container.inboxPublicApi.bulkAssignInboxItems(
        {
          items: data.items.map((item) => ({
            inboxItemId: inboxItemId(item.inboxItemId),
            expectedCommandRevision: item.expectedCommandRevision,
          })),
          assignedToUserId: data.assignedToUserId ? userId(data.assignedToUserId) : null,
        },
        ctx,
      )) as unknown as typeof bulkAssignInboxItemsFn,

    markFeedbackHandled: (async ({
      data,
    }: {
      data: z.infer<typeof markFeedbackHandledDto>
    }) =>
      container.inboxPublicApi.markFeedbackHandled(
        {
          inboxItemId: inboxItemId(data.inboxItemId),
          expected: {
            commandRevision: data.expectedCommandRevision,
            cycleNumber: data.expectedCycleNumber,
            sourceRevision: data.expectedSourceRevision,
            stateRevision: data.expectedStateRevision,
          },
          outcome: data.outcome,
          internalNote: data.internalNote ?? null,
        },
        ctx,
      )) as unknown as typeof markFeedbackHandledFn,

    correctFeedbackHandlingOutcome: (async ({
      data,
    }: {
      data: z.infer<typeof correctFeedbackHandlingOutcomeDto>
    }) =>
      container.inboxPublicApi.correctFeedbackHandlingOutcome(
        {
          inboxItemId: inboxItemId(data.inboxItemId),
          expected: {
            commandRevision: data.expectedCommandRevision,
            cycleNumber: data.expectedCycleNumber,
            sourceRevision: data.expectedSourceRevision,
            stateRevision: data.expectedStateRevision,
            outcomeId: data.expectedOutcomeId,
            outcomeRevision: data.expectedOutcomeRevision,
          },
          outcome: data.outcome,
          internalNote: data.internalNote ?? null,
        },
        ctx,
      )) as unknown as typeof correctFeedbackHandlingOutcomeFn,
  }
}
