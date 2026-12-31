import {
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
import type { InboxServerFns } from '#/contexts/reputation/inbox/ui/page/types'
import { requestReviewAnalysisNowFn } from '#/contexts/ai/server/review-analysis'
import { generateReplySuggestionFn } from '#/contexts/ai/server/reply-suggestion'
import { getPortalPresence } from '#/contexts/portal/server/portal-presence'
import { correctReviewMentionFn } from '#/contexts/ai/server/review-mention-correction'

import { getGuestVoiceInboxFn } from '#/contexts/ai/server/guest-voice-details'
import { GUEST_VOICE_CONTRACT } from '#/contexts/ai/guest-voice/contracts'
import {
  INBOX_PAGE_SIZE,
  ReviewSetUnavailable,
} from '#/contexts/reputation/inbox/ui/page/inbox-search-schema'
import { guestVoiceDetailTarget } from './properties/$propertyId/-guest-voice-details'

export const inboxFns: InboxServerFns = {
  getInboxItems: getInboxItemsFn,
  async getMatchingReviews(propertyId, { detail, ...voice }, cursor) {
    const target = guestVoiceDetailTarget({ detail })
    if (!target)
      throw new ReviewSetUnavailable(propertyId, { range: voice.range, detail })
    const page = await getGuestVoiceInboxFn({
      data: {
        propertyId,
        ...voice,
        target,
        contract: GUEST_VOICE_CONTRACT,
        limit: INBOX_PAGE_SIZE,
        cursor: cursor && { id: cursor.id, sourceDate: cursor.sourceDate.toISOString() },
      },
    })
    // A missing set can simply be stale. Let access errors reach the Inbox
    // so it can also retire the Property’s other cached reads.
    if (!page) throw new ReviewSetUnavailable(propertyId, { range: voice.range, detail })
    return page
  },
  getInboxItemDetail: getInboxItemDetailFn,
  getInboxNotes: getInboxNotesFn,
  getInboxItemHistory: getInboxItemHistoryFn,
  getInboxQueueCounts: getInboxQueueCountsFn,
  getInboxPropertyCounts: getInboxPropertyCountsFn,
  stampLastInboxView: stampLastInboxViewFn,
  updateInboxStatus: updateInboxStatusFn,
  escalateInboxItem: escalateInboxItemFn,
  resolveEscalation: resolveEscalationFn,
  setInboxItemPriority: setInboxItemPriorityFn,
  addInboxNote: addInboxNoteFn,
  assignInboxItem: assignInboxItemFn,
  bulkUpdateInboxStatus: bulkUpdateInboxStatusFn,
  bulkAssignInboxItems: bulkAssignInboxItemsFn,
  markFeedbackHandled: markFeedbackHandledFn,
  correctFeedbackHandlingOutcome: correctFeedbackHandlingOutcomeFn,
  checkReviewOnGoogle: checkReviewOnGoogleFn,
  generateReplySuggestion: generateReplySuggestionFn,
  requestDraft: generateReplySuggestionFn,
  requestReviewAnalysisNow: requestReviewAnalysisNowFn,
  correctReviewMention: correctReviewMentionFn,
  getPortalPresence,
}
