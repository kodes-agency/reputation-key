import {
  createCld3ReplyLanguageDetector,
  resolveConcreteReplyLanguage,
} from '#/shared/ai-reply-language-verifier'
import {
  assertPublishedEditorAccess,
  draftReply,
  submitReply,
  approveReply,
  rejectReply,
  deleteReply,
  retryPublish,
  editPublishedReply,
} from './replies/reply-operations.server'
import {
  checkReplyDraft,
  listReplyTemplates,
  loadReplyTemplate,
  previewReplyTemplate,
  type ResolveReplyTemplateLanguage,
} from './library/layered-reply-template-operations.server'
import {
  getReplyLibrary,
  resetReplyTemplate,
  saveReplyTemplate,
  saveReplyVoice,
  setReplyTemplateHidden,
} from './library/reply-library-layer-operations.server'
import { checkReplyPublication } from './publication/check-reply-publication.server'
import type { ReplyDeps } from './replies/reply-operations.server'
import type { ReplyLibraryRepository } from './library/reply-library-repository.port.server'
import type { ReconcileReplyPublication } from './publication/reconcile-reply-publication.server'
import type { LoggerPort } from '#/shared/domain/logger.port'

import type { AuthContext } from '#/shared/domain/auth-context'
import type { DraftDeliveryCommand } from './replies/reply-delivery.contracts'
import type { PublishedReplyEdit } from './replies/reviewed-reply.contracts'
import { reviewError } from './domain/review-errors'
import {
  createDraftDelivery,
  type DraftDeliveryDependencies,
} from './replies/draft-delivery.server'
import { accountReplyVoice } from './library/account-reply-voice.server'
import { createLibraryLoad } from './library/library-load.server'

export function wireReplyUseCases(
  input: Readonly<{
    deps: ReplyDeps
    delivery?: DraftDeliveryDependencies
    library: ReplyLibraryRepository
    confirmationKey: Uint8Array
    reconcileReplyPublication: ReconcileReplyPublication
    logger: LoggerPort
  }>,
) {
  const draftReplyUseCase = draftReply(input.deps)
  const delivery = input.delivery ? createDraftDelivery(input.delivery) : null
  function reviewed() {
    if (!delivery)
      throw reviewError(
        'invalid_transition',
        'Refresh the review before changing this reply.',
      )
    return delivery
  }
  let replyLanguageDetector:
    | Awaited<ReturnType<typeof createCld3ReplyLanguageDetector>>
    | undefined
  const resolveReplyLanguage: ResolveReplyTemplateLanguage = async (request) => {
    replyLanguageDetector ??= await createCld3ReplyLanguageDetector()
    return resolveConcreteReplyLanguage({ ...request, detector: replyLanguageDetector })
  }
  const layeredReplyTemplateDeps = {
    repository: input.library,
    ...(input.delivery ? { libraryDelivery: createLibraryLoad(input.delivery) } : {}),
    reviewRepo: input.deps.reviewRepo,
    staffPublicApi: input.deps.staffPublicApi,
    draftReply: draftReplyUseCase,
    clock: input.deps.clock,
    confirmationKey: input.confirmationKey,
    resolveReplyLanguage,
  }
  const replyLibraryDeps = {
    repository: input.library,
    staffPublicApi: input.deps.staffPublicApi,
  }

  return Object.freeze({
    draft: draftReplyUseCase,
    deliver: (command: DraftDeliveryCommand, ctx: AuthContext) =>
      reviewed().command(command, ctx),
    inspectEdit: async (command: PublishedReplyEdit, ctx: AuthContext) => {
      await assertPublishedEditorAccess(input.deps, ctx, command)
      return reviewed().inspectPublishedEdit(command, ctx)
    },
    submit: submitReply(input.deps),
    approve: approveReply(input.deps),
    reject: rejectReply(input.deps),
    delete: deleteReply(input.deps),
    retryPublish: retryPublish(input.deps),
    checkPublication: checkReplyPublication({
      replyRepo: input.deps.replyRepo,
      reviewRepo: input.deps.reviewRepo,
      staffPublicApi: input.deps.staffPublicApi,
      commandStore: input.deps.commandStore,
      dispatchEvidence: input.deps.dispatchEvidence,
      reconcileReplyPublication: input.reconcileReplyPublication,
      clock: input.deps.clock,
      logger: input.logger,
    }),
    editPublished: editPublishedReply(input.deps),
    listTemplates: listReplyTemplates(layeredReplyTemplateDeps),
    loadTemplate: loadReplyTemplate(layeredReplyTemplateDeps),
    previewTemplate: previewReplyTemplate(layeredReplyTemplateDeps),
    checkDraft: checkReplyDraft(layeredReplyTemplateDeps),
    ...accountReplyVoice(input.library),
    getLibrary: getReplyLibrary(replyLibraryDeps),
    saveVoice: saveReplyVoice(replyLibraryDeps),
    saveTemplate: saveReplyTemplate(replyLibraryDeps),
    setTemplateHidden: setReplyTemplateHidden(replyLibraryDeps),
    resetTemplate: resetReplyTemplate(replyLibraryDeps),
  })
}
