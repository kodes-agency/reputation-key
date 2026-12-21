import type { Action } from '#/components/hooks/use-action'
import type {
  ReplyLibraryDto,
  ReplyLibraryTemplateDto,
} from '#/contexts/reputation/library/contracts'
import { resolveReplyLibraryTemplates } from '#/contexts/reputation/library/reply-library-resolver.contracts'
import { BUILTIN_REPLY_LIBRARY } from '#/shared/reply-library/builtin-library'
import {
  BUILTIN_REPLY_VOICE,
  resolveVoice,
  type ReplyVoiceOverride,
} from '#/shared/reply-library/reply-voice'

export function replyLibraryFixture(
  overrides: Partial<ReplyLibraryDto> = {},
): ReplyLibraryDto {
  const builtin = resolveVoice(BUILTIN_REPLY_VOICE, null, null)
  return {
    voice: builtin,
    accountVoice: builtin,
    voiceVersion: { account: 0, property: 0 },
    templates: resolveReplyLibraryTemplates({
      builtin: BUILTIN_REPLY_LIBRARY,
      accountTemplates: [],
      propertyTemplates: [],
      visibility: [],
    }),
    supportedLanguages: ['en-Latn', 'es-Latn'],
    canManage: true,
    reviewedReplies: true,
    ...overrides,
  }
}

const ACCOUNT_DEFAULTS: ReplyVoiceOverride = {
  overriddenFields: ['contact', 'signerName', 'signerTitle'],
  contact: 'guests@harbor.example',
  signerName: 'Elena Park',
  signerTitle: 'Guest relations',
}

const PROPERTY_OWN: ReplyVoiceOverride = {
  overriddenFields: ['signerName'],
  signerName: 'Marco Diaz',
  localized: { 'es-Latn': { signOffWords: { negative: ['Atentamente'] } } },
}

/**
 * Account defaults at version 7 and this property's own values at version 3:
 * the property keeps its signer and Spanish sign-off while it inherits the
 * account contact and title.
 */
export function replyLibraryWithAccountDefaults(
  overrides: Partial<ReplyLibraryDto> = {},
): ReplyLibraryDto {
  return replyLibraryFixture({
    voice: resolveVoice(BUILTIN_REPLY_VOICE, ACCOUNT_DEFAULTS, PROPERTY_OWN),
    accountVoice: resolveVoice(BUILTIN_REPLY_VOICE, ACCOUNT_DEFAULTS, null),
    voiceVersion: { account: 7, property: 3 },
    ...overrides,
  })
}

export function withTemplateStatus(
  template: ReplyLibraryTemplateDto,
  status: ReplyLibraryTemplateDto['status'],
): ReplyLibraryTemplateDto {
  return {
    ...template,
    layer: status === 'builtin' ? 'builtin' : 'property',
    revision: status === 'builtin' ? template.revision : 2,
    status,
  }
}

export function storyAction<TInput, TOutput>(result: TOutput): Action<TInput, TOutput> {
  const execute = async (_input: TInput) => result
  return Object.assign(execute, {
    isPending: false,
    error: null,
    isSuccess: false,
    data: null,
  })
}
