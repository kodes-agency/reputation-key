import type {
  DraftEditMetric,
  DraftRequestMeasurementEvent,
} from '#/shared/domain/draft-measurement'
import type { DraftCommand, DraftResult } from '#/shared/reply/draft-session'
import type { ReplyRevision } from '#/shared/reply/reply-revision'
import type { InboxItemDetailResult } from '#/contexts/reputation/public-api'
import type { DraftAcknowledgement, SavedReply } from '../../saved-reply.contracts'
import type { DraftDeliveryCommand } from '../../reply-delivery.contracts'
import type { ReplyEditorDetails } from '../../reply-editor-inputs.contracts'
import type { ReviewedReply, CommitReplyEdit } from '../../reviewed-reply.contracts'
import type { DetailRepairPreview } from './reply-detail-repair-model'
import type {
  PublishedEditPreview,
  PreviewReplyEdit,
} from './reviewed-published-editor-state'
import type { DraftPreviewTransport } from './draft-preview-channel'
import type {
  ListReplyTemplatesInput,
  LoadReplyTemplateInput,
  LoadedReplyTemplateDto,
  ReplyTemplateListResultDto,
  ReplyTemplatePreviewDto,
  ReplyDraftCheckDto,
} from '../../../library/contracts'

export type DeliveryOutcome =
  | DraftAcknowledgement
  | DetailRepairPreview
  | Readonly<{ status: 'removed'; reply: null }>
  | Readonly<{ status: 'cleared'; reply: SavedReply }>
  | Readonly<{ status: 'returned'; withdrawn: boolean; reply: SavedReply | null }>

export type SubmitReviewed = ReviewedReply & Readonly<{ measurement?: DraftEditMetric }>

/** All commands carry their own immutable screen. No callback reads a newer
 * pair, guest UUID or actor to complete an older command. */
export type ReviewedEditorActions = Readonly<{
  refresh: () => Promise<InboxItemDetailResult>
  /** Invalidate the command's original review if it settles after departure. */
  reread?: () => void
  reviewedBase?: (screen: ReplyEditorDetails) => void
  transport: DraftPreviewTransport
  ordinary: (command: DraftCommand, signal: AbortSignal) => Promise<DraftResult>
  send: (command: DraftDeliveryCommand) => Promise<DeliveryOutcome>
  acknowledge: (
    before: ReplyEditorDetails,
    saved: SavedReply | null,
    transition?: boolean,
  ) => void
  submit: (input: SubmitReviewed) => Promise<unknown>
  remove: (expected: ReplyRevision) => Promise<void>
  measure: (event: DraftRequestMeasurementEvent) => void
  check: (text: string) => Promise<ReplyDraftCheckDto>
  list: (
    input: ListReplyTemplatesInput,
  ) => Promise<ReplyTemplateListResultDto | ReplyTemplatePreviewDto>
  load: (command: LoadReplyTemplateInput) => Promise<LoadedReplyTemplateDto>
  previewEdit: (input: PreviewReplyEdit) => Promise<PublishedEditPreview>
  commitEdit: (input: CommitReplyEdit) => Promise<void>
}>
