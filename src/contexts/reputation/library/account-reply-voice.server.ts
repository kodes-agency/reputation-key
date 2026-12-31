import type { AuthContext } from '#/shared/domain/auth-context'
import { canForContext, scopeForPermission } from '#/shared/domain/permissions'
import { reviewError } from '../domain/review-errors'
import { saveAccountReplyVoiceSchema, type SaveAccountReplyVoice } from './contracts'
import type { ReplyLibraryRepository } from './reply-library-repository.port.server'

export function requireAccountVoiceAccess(ctx: AuthContext) {
  if (
    ctx.role !== 'AccountAdmin' ||
    !canForContext(ctx, 'reply_library.manage') ||
    scopeForPermission(ctx, 'reply_library.manage') !== 'organization'
  )
    throw reviewError(
      'forbidden',
      'Only account administrators can change reply defaults.',
    )
}

export function accountReplyVoice(
  repository: Pick<ReplyLibraryRepository, 'loadAccountVoice' | 'saveVoice'>,
) {
  return {
    getAccountVoice(ctx: AuthContext) {
      requireAccountVoiceAccess(ctx)
      return repository.loadAccountVoice(ctx.organizationId)
    },
    async saveAccountVoice(request: SaveAccountReplyVoice, ctx: AuthContext) {
      requireAccountVoiceAccess(ctx)
      const parsed = saveAccountReplyVoiceSchema.safeParse(request)
      if (!parsed.success)
        throw reviewError('invalid_input', 'Review your changes to the reply defaults.')
      const { set, localized, expectedVersion, expectedPropertiesRevision } = parsed.data
      const result = await repository.saveVoice({
        organizationId: ctx.organizationId,
        actorId: ctx.userId,
        scope: 'account',
        propertyId: null,
        expectedVersion,
        expectedPropertiesRevision,
        set,
        reset: [],
        ...(localized ? { localized } : {}),
      })
      if (result === 'version_conflict')
        throw reviewError(
          'invalid_input',
          'Reply settings or properties changed. Review the latest values and try again.',
        )
      return repository.loadAccountVoice(ctx.organizationId)
    },
  }
}
