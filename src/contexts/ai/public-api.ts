// AI context — supported cross-context and presentation-facing contract.
// Consumers must not import AI domain, ports, adapters, jobs, or provider
// control directly. Composition roots may wire infrastructure through build.ts.

// Guest voice 2.0: what the page and the issue drawer are drawn from. `Window`,
// `Change` and `EvidenceLevel` are the read model's own names; they leave here
// prefixed, so a consumer's `Window` is still the browser's.
export type {
  GuestVoiceV2Range,
  GuestVoiceV2Response,
} from './guest-voice/get-guest-voice.server'
export type {
  ChangedItem,
  FixFirstItem,
  GuestsLoveItem,
  GuestVoiceV2NotEnough,
  GuestVoiceV2Read,
  GuestVoiceV2Ready,
  InShortLine,
  IssueDrawer,
  IssueStatistics,
  LatestReview,
  LiveEvidence,
  StaffPraiseLine,
  TopicRow,
  WatchItem,
  Change as GuestVoiceChange,
  EvidenceLevel as GuestVoiceEvidenceLevel,
  Window as GuestVoiceWindow,
} from './guest-voice/contracts'
// The vocabulary is the v3 analysis's own (`src/shared`); the page speaks of an Urgent
// "reason", not of a review-analysis one.
export type { ReviewTopicV3 } from '#/shared/analysis/review-topic-taxonomy'
export type { ReviewUrgentReasonV3 as UrgentReasonV3 } from '#/shared/analysis/review-analysis-v3'

export type {
  GenerateReplySuggestionInput,
  GenerateReplySuggestionResult,
} from './reply/generate-suggestion.server'

export type {
  CorrectReviewMentionResult,
  MentionCorrectionAction,
} from './analysis/correct-review-mention.server'

export type {
  AiEvent,
  AiPropertyTrendGenerationRequested,
  AiReviewAnalysisBackfillRequested,
  AiReviewUrgentDetected,
  AiGuestVoiceSummaryReady,
} from './domain/events'
export type { ReviewAnalysisProgress } from './replay/read-review-analysis-progress.server'
export type { RequestReviewAnalysisNowResult } from './replay/request-review-analysis-now.server'
export type { AiOrganizationMonthSpend } from './execution/ai-organization-spend.server'

export type {
  GuestVoiceBasis,
  GuestVoiceWindowContext,
  UrgentConcernItem,
  GuestVoiceSeriousConcerns,
  RatingTrendPeriod,
  GuestVoiceRatingMonth,
  GuestVoiceRatingTrend,
  GuestVoiceTopicStatus,
  GuestVoiceTopicAssessment,
  GuestVoiceDetailTarget,
  GuestVoiceDetailRead,
  GuestVoiceConcernDrawer,
  GuestVoiceTopicDrawer,
  GuestVoiceCauseRow,
  GuestVoiceMatchingReviewScope,
  GuestVoiceHistoryMonth,
} from './guest-voice/contracts'
export type {
  ReadGuestVoiceDetailInput,
  ReadGuestVoiceDetail,
  GuestVoiceDetailResponse,
} from './guest-voice/get-detail.server'

// Guest Voice `coverage-v1`: the interactive answer (Overview, Guest Voice and its
// details), its coverage, its example links and what its check takes and returns. Types
// only, because browser code never imports this file at runtime: the check itself is
// loaded lazily from `guest-voice/guest-voice-interactive.contracts.ts`, behind the
// `isGuestVoiceQueryKey` prefix check. Scope candidates, repository records, source sizes
// and the facts reader stay inside the context.
export type {
  GuestVoiceContract,
  GuestVoiceReadRange,
  GuestVoiceInboxSearch,
  GuestVoiceReadFailure,
  GuestVoicePageRead,
  GuestVoicePeriodPageRead,
  GuestVoiceDisabledRead,
  GuestVoiceFailedRead,
  GuestVoiceUnknownTotalRead,
  GuestVoicePreparingRead,
  GuestVoiceCoverageOnlyRead,
  GuestVoiceLowVolumeRead,
  GuestVoiceFullRead,
  GuestVoiceDisplayLabel,
  GuestVoiceInShortLine,
  GuestVoiceIssueCard,
  GuestVoiceFixFirstCard,
  GuestVoiceWatchCard,
  GuestVoiceChangedCard,
  GuestVoiceCauseCount,
  GuestVoiceStaffPraise,
  GuestVoiceSeriousReports,
  GuestVoiceConcernSummary,
  GuestVoiceDetailResult,
  GuestVoiceDrawer,
  GuestVoiceIssueDetail,
  GuestVoiceConcernDetail,
  GuestVoiceTopicDetail,
  GuestVoiceTopicIssueRow,
  GuestVoiceSupportMonth,
  GuestVoiceDetailEvidence,
  GuestVoiceCoverage,
  GuestVoicePeriod,
  GuestVoiceBreakdown,
  GuestVoiceBreakdownGap,
  GuestVoiceAnnualEligibility,
  GuestVoiceComparisonBasis,
  GuestVoiceConcernCoverage,
  GuestVoiceExample,
  GuestVoiceRecentReview,
  GuestVoiceCheckProblem,
  GuestVoicePageExpectation,
  GuestVoiceDetailExpectation,
} from './guest-voice/contracts'
export type { GuestVoiceCheck } from './guest-voice/guest-voice-interactive.contracts'

// Operator commands and the worker reach history replay only through here.
export type { ReplyWriterAuthority } from './reply/reply-writer-authority.server'
export {
  AI_BACKLOG_DRAIN_CONCURRENCY,
  AI_BACKLOG_DRAIN_PEAK_CLIENTS,
} from './replay/contracts'
export { createApproveReviewAnalysisEnrollment } from './replay/approve-enrollment.server'
export { createReviewAnalysisEnrollmentAdapter } from './replay/enrollment-store.server'
export {
  listSpentReviewAnalyses,
  reopenSpentReviewAnalyses,
} from './replay/reopen-store.server'
