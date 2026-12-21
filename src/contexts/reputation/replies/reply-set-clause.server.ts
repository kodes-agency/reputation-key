// Shared SET-clause builder for reply guarded updates.
//
// Used by every guarded reply write (reputation/replies/store.server.ts: the reply
// repository's draft save and the atomic ReplyCommandStore), so they all apply
// the identical field mapping.

import type { ConditionalReplyUpdate } from './reply-repository.port.server'

// fallow-ignore-next-line complexity -- flat optional-column mapping mirrors the single reply persistence contract
export function buildReplySetClause(
  updates: ConditionalReplyUpdate,
  updatedAt: Date,
): Record<string, unknown> {
  const setClause: Record<string, unknown> = { updatedAt }
  if (updates.status !== undefined) setClause.status = updates.status
  if (updates.submittedInputVersion !== undefined)
    setClause.submittedInputVersion = updates.submittedInputVersion
  if (updates.status && updates.status !== 'pending_approval')
    setClause.submittedInputVersion = null
  if (updates.reviewedDetails !== undefined) {
    Object.assign(setClause, {
      originKind: 'manual',
      originSelectionId: null,
      originInputVersion: null,
      adoptionId: null,
      originWriter: null,
      detailBlocks: updates.reviewedDetails,
      templateLayer: null,
      templateRef: null,
      templateRevision: null,
      templateWordingKey: null,
      voiceDigest: null,
      voiceChoices: null,
    })
  }
  if (updates.text !== undefined) setClause.text = updates.text
  if (updates.replyLanguageTag !== undefined)
    setClause.replyLanguageTag = updates.replyLanguageTag
  if (updates.templateLayer !== undefined) setClause.templateLayer = updates.templateLayer
  if (updates.templateRef !== undefined) setClause.templateRef = updates.templateRef
  if (updates.templateRevision !== undefined)
    setClause.templateRevision = updates.templateRevision
  if (updates.templateWordingKey !== undefined)
    setClause.templateWordingKey = updates.templateWordingKey
  if (updates.voiceDigest !== undefined) setClause.voiceDigest = updates.voiceDigest
  if (updates.voiceChoices !== undefined) setClause.voiceChoices = updates.voiceChoices
  if (updates.aiGenerated !== undefined) {
    setClause.aiGenerated = updates.aiGenerated
    if (!updates.aiGenerated) {
      setClause.authorship = 'human'
      setClause.originOperationId = null
      setClause.originSourceEpoch = null
      setClause.originSourceRevision = null
      setClause.originBaseReplyStateRevision = null
      setClause.originReplyDraftingEpoch = null
      setClause.originPropertyProfileVersion = null
      setClause.originAiProfileVersion = null
      setClause.originReplyTemplateId = null
      setClause.originReplyTemplateCatalogueVersion = null
      setClause.originReplyTemplateCatalogueDigest = null
      setClause.originConcreteLanguageTag = null
      setClause.originTemplateGroup = null
      setClause.aiDraftExpiresAt = null
    }
  }
  if (updates.submittedAt !== undefined) setClause.submittedAt = updates.submittedAt
  if (updates.submittedBy !== undefined) setClause.submittedBy = updates.submittedBy
  if (updates.approvedBy !== undefined) setClause.approvedBy = updates.approvedBy
  if (updates.approvedAt !== undefined) setClause.approvedAt = updates.approvedAt
  if (updates.rejectedBy !== undefined) setClause.rejectedBy = updates.rejectedBy
  if (updates.rejectionReason !== undefined)
    setClause.rejectionReason = updates.rejectionReason
  if (updates.publishedAt !== undefined) setClause.publishedAt = updates.publishedAt
  // Publication state machine fields.
  if (updates.publicationState !== undefined)
    setClause.publicationState = updates.publicationState
  if (updates.publicationCycle !== undefined)
    setClause.publicationCycle = updates.publicationCycle
  if (updates.publicationAttempts !== undefined)
    setClause.publicationAttempts = updates.publicationAttempts
  if (updates.publicationLastErrorClass !== undefined)
    setClause.publicationLastErrorClass = updates.publicationLastErrorClass
  if (updates.reconcileDueAt !== undefined)
    setClause.reconcileDueAt = updates.reconcileDueAt
  return setClause
}
