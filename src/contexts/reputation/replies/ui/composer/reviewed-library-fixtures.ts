import type {
  LoadReplyTemplateInput,
  LoadedReplyTemplateDto,
  ReplyTemplateListResultDto,
  ReplyTemplatePreviewDto,
} from '../../../library/contracts'
import { pair, savedReply, scope } from './reviewed-editor-fixtures'

const VERSION = 'c'.repeat(64)
export const REF = 'builtin:MIXED_REVIEW'
export const TITLE = 'Mixed review'
export const FIRST =
  'Thank you for telling us about breakfast. We have shared it with the team.'
export const SECOND = 'Thanks for the note about breakfast. The kitchen team has read it.'

export const LIST: ReplyTemplateListResultDto = {
  inputVersion: VERSION,
  groups: [{ languageGroup: 'en-Latn', templates: [{ id: REF, title: TITLE }] }],
  recommendedTemplateId: null,
  recommendedReason: null,
}

export function preview(key: string, text: string, unfinished: string[] = []) {
  return {
    kind: 'preview_library',
    choiceId: `choice-${key}`,
    templateRevision: 3,
    ref: REF,
    text,
    languageTag: 'en-Latn',
    expectedReply: pair,
    bodyOnly: true,
    unfinished,
    hasAlternativeWording: true,
    reviewed: {
      inputVersion: VERSION,
      confirmation: `v1.${'1'.repeat(13)}.${'a'.repeat(64)}`,
      wordingKey: key,
    },
  } satisfies ReplyTemplatePreviewDto
}

export function loadedFrom(command: LoadReplyTemplateInput): LoadedReplyTemplateDto {
  const words = command.excludeWordingKeys?.length ? SECOND : FIRST
  const key = command.excludeWordingKeys?.length ? 'w2' : 'w1'
  const next = savedReply({
    stateRevision: pair.stateRevision + 1,
    text: words,
    origin: 'local',
  })
  return {
    ...next,
    duplicateCheck: null,
    hasAlternativeWording: true,
    acknowledgement: {
      origin: 'library_load',
      choiceId: `choice-${key}`,
      successor: { id: next.id, stateRevision: next.stateRevision },
      ref: REF,
      templateRevision: 3,
      wordingKey: key,
      predecessor: 'saved',
      restorationReceipt: 'rv1.reply-restore-v1.receipt',
      warnings: [],
      replyInputVersion: scope.replyInputVersion,
    },
  }
}
