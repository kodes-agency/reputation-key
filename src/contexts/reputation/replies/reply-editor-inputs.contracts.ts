import type { AuthContext } from '#/shared/domain/auth-context'
import type { BuiltinReplyVoiceLanguageGroup } from '#/shared/reply-library/reply-voice-language-groups'
import type { DisplayedReply, ReplyTarget } from './reply-delivery.contracts'
import type { ReviewedAction } from './reviewed-reply.contracts'

export type ReplyEditorRequest = DisplayedReply &
  Readonly<{ observedCycle: number | null }>
export type ReplyEditorVersions = Readonly<{
  voiceVersion: string
  profileVersion: string
  catalogueVersion: string
}>
export type ReplyEditorDetails = ReplyEditorRequest &
  ReplyEditorVersions &
  Readonly<{
    status: 'current'
    route: 'rating' | 'short_phrase' | 'written' | 'manual'
    localReason:
      | 'choose_language'
      | 'unavailable'
      | 'phrase_opening_unavailable'
      | 'phrase_style_unavailable'
      | null
    defaultTarget: Exclude<ReplyTarget, { kind: 'explicit' }>
    guestLanguage: string | null
    propertyDefault: string | null
    targets: readonly BuiltinReplyVoiceLanguageGroup[]
    action: ReviewedAction | null
  }>
export type ReplyEditorState = ReplyEditorDetails | Readonly<{ status: 'unavailable' }>
export type ReplyDeliveryScope = (
  scope: Readonly<{
    organizationId: string
    propertyId: string
  }>,
) => boolean

export type ReadReplyEditor = ((
  input: ReplyEditorRequest,
  actor: AuthContext,
) => Promise<ReplyEditorDetails>) & { readonly appliesTo?: ReplyDeliveryScope }
