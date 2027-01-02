// Aggregated type of every server fn the InboxPageV2 subtree consumes.
//
// Routes construct this object and pass it as `inboxFns`; child components and
// hooks receive the relevant fn and wrap it with useServerFn/useActionMutation.
// This is the compliant prop channel per src/components/CONTEXT.md "Server-function boundary" —
// components never value-import from contexts/*/server. These imports are
// type-only (used in `typeof` positions), which the boundary gate allows.
//
// Note: getLastVisitCountFn is NOT here — InboxVisitBadge mounts in the global
// manager layout (routes/_authenticated.tsx), not via InboxPageV2. The property
// list is likewise route data; only its per-queue counts are read from here.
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
  addInboxNoteFn,
  assignInboxItemFn,
  bulkUpdateInboxStatusFn,
  bulkAssignInboxItemsFn,
  markFeedbackHandledFn,
  correctFeedbackHandlingOutcomeFn,
  checkReviewOnGoogleFn,
  setInboxItemPriorityFn,
} from '#/contexts/reputation/server/inbox'
import type { generateReplySuggestionFn } from '#/contexts/ai/server/reply-suggestion'
import type { requestReviewAnalysisNowFn } from '#/contexts/ai/server/review-analysis'
import type {
  CorrectReviewMentionResult,
  MentionCorrectionAction,
} from '#/contexts/ai/public-api'

import type { Cursor } from '#/contexts/reputation/public-api'
import type { InboxSearchParams } from './inbox-search-schema'

type ServerCall<T> = T extends (...args: infer Args) => infer Result
  ? (...args: Args) => Result
  : never

type SuggestionCall = ServerCall<typeof generateReplySuggestionFn>
type SuggestionInput = Parameters<SuggestionCall>[0]
// The original template caller has no subscriber or adoption authority.
export type GenerateReplySuggestionCall = (
  input: Omit<SuggestionInput, 'data'> & {
    data: Exclude<SuggestionInput['data'], { v: 3 }>
  },
) => ReturnType<SuggestionCall>

export type InboxServerFns = Readonly<{
  getInboxItems: typeof getInboxItemsFn
  getMatchingReviews?: (
    propertyId: string,
    voice: NonNullable<InboxSearchParams['voice']>,
    cursor: Cursor | undefined,
  ) => Promise<Awaited<ReturnType<typeof getInboxItemsFn>> & { openReportCount?: number }>
  getInboxItemDetail: typeof getInboxItemDetailFn
  getInboxNotes: typeof getInboxNotesFn
  getInboxItemHistory: typeof getInboxItemHistoryFn
  getInboxQueueCounts: typeof getInboxQueueCountsFn
  getInboxPropertyCounts: typeof getInboxPropertyCountsFn
  stampLastInboxView: typeof stampLastInboxViewFn
  updateInboxStatus: typeof updateInboxStatusFn
  escalateInboxItem: typeof escalateInboxItemFn
  resolveEscalation: typeof resolveEscalationFn
  setInboxItemPriority: typeof setInboxItemPriorityFn
  addInboxNote: typeof addInboxNoteFn
  assignInboxItem: typeof assignInboxItemFn
  bulkUpdateInboxStatus: typeof bulkUpdateInboxStatusFn
  bulkAssignInboxItems: typeof bulkAssignInboxItemsFn
  markFeedbackHandled: typeof markFeedbackHandledFn
  correctFeedbackHandlingOutcome: typeof correctFeedbackHandlingOutcomeFn
  /** Absent where there is no Google to read (the action is then not offered). */
  checkReviewOnGoogle?: typeof checkReviewOnGoogleFn
  generateReplySuggestion?: GenerateReplySuggestionCall
  requestDraft?: SuggestionCall
  requestReviewAnalysisNow?: typeof requestReviewAnalysisNowFn
  /**
   * "Correct topics": a manager's word on what the analysis said of one review. A plain
   * function, not a server function's type, because the route fetches the server
   * function with its first use (`routes/_authenticated/-inbox-fns.ts` says why).
   * Absent where the Inbox offers no corrections.
   */
  correctReviewMention?: (
    input: Readonly<{ data: ReviewMentionCorrectionRequest }>,
  ) => Promise<CorrectReviewMentionResult>
  /**
   * Whether a scope has a Portal: the empty To handle queue offers a feedback
   * page only where there is none. A plain function, not a server function's
   * type, because the route fetches the server function with its first use
   * (`routes/_authenticated/-inbox-fns.ts` says why).
   */
  getPortalPresence?: (
    input: Readonly<{ data: { propertyId?: string } }>,
  ) => Promise<PortalPresence>
}>

/** What a correction names: the review, the reading it was made on, the mention, and the word. */
export type ReviewMentionCorrectionRequest = Readonly<{
  reviewId: string
  analysisSequence: number
  mentionOrdinal: number
  action: MentionCorrectionAction
}>

/** The answer to "does this scope have a Portal?": a yes or a no, nothing of any Portal. */
export type PortalPresence = Readonly<{ hasPortal: boolean }>

/** Functions consumed by the Inbox detail content subtree. */
export type InboxDetailFns = Pick<
  InboxServerFns,
  | 'getInboxItemDetail'
  | 'getInboxItemHistory'
  | 'addInboxNote'
  | 'generateReplySuggestion'
  | 'requestDraft'
  | 'requestReviewAnalysisNow'
  | 'correctReviewMention'
>
