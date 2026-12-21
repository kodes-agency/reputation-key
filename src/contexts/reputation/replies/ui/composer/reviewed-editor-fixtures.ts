import { organizationId, propertyId, reviewId, replyId } from '#/shared/domain/ids'
import type { ReplyEditorDetails } from '../../reply-editor-inputs.contracts'
import type { SavedReply } from '../../saved-reply.contracts'
import type { ReviewedAction } from '../../reviewed-reply.contracts'
import type { DraftPreview } from '#/shared/reply/draft-session'

export const scope = {
  reviewId: reviewId('0189c5e1-0174-41f0-bf41-09fc0d607a72'),
  propertyId: propertyId('9fa7a7ac-0384-488a-a044-071547a326cc'),
  replyInputVersion: 'a5358209-41e1-4554-bbc7-fb7d88e0c511',
}
export const pair = {
  id: replyId('e510c92f-cc4f-408f-9f64-fc06941ca008'),
  stateRevision: 7,
}
export const generation = 'aa518c91-458f-43dd-b486-53bb28a95649'
const versions = {
  voiceVersion: '1'.repeat(64),
  profileVersion: '2'.repeat(64),
  catalogueVersion: '3'.repeat(64),
}
export function editorRead(
  current: SavedReply | null = null,
  changes: Partial<ReplyEditorDetails> = {},
): ReplyEditorDetails {
  const expectedReply = current
    ? { id: current.id, stateRevision: current.stateRevision }
    : null
  const action: ReviewedAction | null =
    expectedReply && current
      ? {
          expectedReply,
          reviewId: scope.reviewId,
          expectedInputVersion: scope.replyInputVersion,
          observedCycle: current.publicationCycle,
          origin: current.origin,
          warnings: current.warnings,
          decision: { kind: 'submit' },
          staleSelection: false,
          shorter: false,
        }
      : null
  return {
    status: 'current',
    ...scope,
    ...versions,
    expectedReply,
    observedCycle: current?.publicationCycle ?? null,
    route: 'written',
    localReason: null,
    defaultTarget: { kind: 'review_language' },
    guestLanguage: 'en-Latn',
    propertyDefault: 'bg-Cyrl',
    targets: [],
    action,
    ...changes,
  }
}

export function savedReply(changes: Partial<SavedReply> = {}): SavedReply {
  return {
    ...pair,
    reviewId: scope.reviewId,
    organizationId: organizationId('b68d5a26-5901-42b9-bae3-f0f751bbbc25'),
    status: 'draft',
    source: 'internal',
    text: 'My original draft',
    aiGenerated: false,
    origin: 'manual',
    warnings: [],
    replyLanguageTag: 'en-Latn',
    createdBy: null,
    approvedBy: null,
    rejectedBy: null,
    rejectionReason: null,
    submittedAt: null,
    approvedAt: null,
    publishedAt: null,
    publicationState: null,
    publicationCycle: 0,
    publicationAttempts: 0,
    publicationLastErrorClass: null,
    reconcileDueAt: null,
    createdAt: new Date(1),
    updatedAt: new Date(1),
    ...changes,
  }
}
export function previewDraft(local = false, now = Date.now()): DraftPreview {
  const shared = {
    ...versions,
    replyInputVersion: scope.replyInputVersion,
    target: { kind: 'review_language' } as const,
    languageTag: 'en-Latn',
    guestLanguage: 'en-Latn',
    overrides: [],
    scenario: 'praise' as const,
    expiresAt: now + 60000,
    text: 'Thank you for sharing your experience at breakfast.',
  }
  return local
    ? {
        ...shared,
        status: 'local_preview',
        reason: 'short_phrase',
        credential: 'rv1.local-preview-v1.mock',
      }
    : { ...shared, status: 'writer_preview', credential: 'rv1.writer-preview-v1.mock' }
}
