import type {
  organizationReplyVoices,
  propertyReplyVoices,
} from '#/shared/db/schema/reply-library.schema'
import { organizationId, type PropertyId } from '#/shared/domain/ids'
import type {
  ReplyVoiceField,
  ReplyVoiceOverride,
  ReplyVoiceSettings,
} from '#/shared/reply-library/reply-voice'
import type { StoredReplyVoice } from './reply-library-repository.port.server'
type VoiceRow =
  | typeof organizationReplyVoices.$inferSelect
  | typeof propertyReplyVoices.$inferSelect
export type MutableVoiceSettings = {
  -readonly [Field in keyof ReplyVoiceSettings]?: ReplyVoiceSettings[Field]
}

const VOICE_FIELDS: readonly ReplyVoiceField[] = [
  'useFirstName',
  'privacyMode',
  'greetingStyle',
  'contact',
  'emojiMode',
  'emojiSet',
  'signerName',
  'signerTitle',
  'businessNameShort',
  'visitWordKey',
]
const VOICE_FIELD_SET = new Set<string>(VOICE_FIELDS)

export function voiceFromRow(
  row: VoiceRow,
  property: PropertyId | null,
): StoredReplyVoice {
  const overriddenFields = row.overriddenFields.filter(
    (field): field is ReplyVoiceField => VOICE_FIELD_SET.has(field),
  )
  const values: MutableVoiceSettings = {}
  if (overriddenFields.includes('useFirstName'))
    values.useFirstName = row.useFirstName ?? false
  if (overriddenFields.includes('privacyMode'))
    values.privacyMode = row.privacyMode ?? false
  if (overriddenFields.includes('greetingStyle')) {
    values.greetingStyle = {
      positive: row.greetingPositive as 'hi' | 'hello' | 'dear',
      negative: row.greetingNegative as 'hi' | 'hello' | 'dear',
    }
  }
  if (overriddenFields.includes('contact')) values.contact = row.contact
  if (overriddenFields.includes('emojiMode'))
    values.emojiMode = row.emojiMode as 'off' | 'positive'
  if (overriddenFields.includes('emojiSet')) values.emojiSet = row.emojiSet ?? []
  if (overriddenFields.includes('signerName')) values.signerName = row.signerName
  if (overriddenFields.includes('signerTitle')) values.signerTitle = row.signerTitle
  if (overriddenFields.includes('businessNameShort'))
    values.businessNameShort = row.businessNameShort
  if (overriddenFields.includes('visitWordKey'))
    values.visitWordKey = row.visitWordKey ?? 'visit'
  return {
    organizationId: organizationId(row.organizationId),
    propertyId: property,
    overriddenFields,
    localized: row.localized as ReplyVoiceOverride['localized'],
    version: row.version,
    ...values,
  }
}
