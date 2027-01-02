import type {
  AccountReplyVoice,
  SaveAccountReplyVoice,
  ReplyLibraryDto,
  SaveReplyVoiceInput,
} from '#/contexts/reputation/library/contracts'
import type {
  ReplyVoiceField,
  ReplyVoiceSettings,
  ResolvedReplyVoice,
} from '#/shared/reply-library/reply-voice'
import {
  BUILTIN_REPLY_VOICE_LANGUAGE_GROUPS,
  type BuiltinReplyVoiceLanguageGroup,
} from '#/shared/reply-library/reply-voice-language-groups'

export type VoiceLanguage = BuiltinReplyVoiceLanguageGroup
export type VoiceListKey =
  | 'positiveText'
  | 'positiveRatingOnly'
  | 'threeStar'
  | 'negative'
  | 'contactSentences'
  | 'positiveSignOff'
  | 'negativeSignOff'

export type VoiceDraft = Readonly<{
  useFirstName: boolean
  privacyMode: boolean
  positiveGreeting: 'hi' | 'hello' | 'dear'
  negativeGreeting: 'hi' | 'hello' | 'dear'
  businessName: string
  signerName: string
  signerTitle: string
  contact: string
  emojiMode: 'off' | 'positive'
  emojiSet: string
  visitWordKey: string
  language: VoiceLanguage
  lists: Record<VoiceLanguage, Record<VoiceListKey, string>>
}>

export const VOICE_LANGUAGES: readonly Readonly<{
  value: VoiceLanguage
  label: string
}>[] = [
  { value: 'en-Latn', label: 'English' },
  { value: 'es-Latn', label: 'Español' },
  { value: 'bg-Cyrl', label: 'Български' },
]
export const LEGACY_VOICE_LANGUAGES = VOICE_LANGUAGES.filter(
  ({ value }) => value !== 'bg-Cyrl',
)

export const voiceLanguageLabel = (language: VoiceLanguage): string =>
  VOICE_LANGUAGES.find(({ value }) => value === language)?.label ?? language

export const GREETINGS = [
  { value: 'hi', label: 'Hi' },
  { value: 'hello', label: 'Hello' },
  { value: 'dear', label: 'Dear' },
] as const

export const WORDING_LISTS: readonly Readonly<{
  key: VoiceListKey
  label: string
}>[] = [
  { key: 'positiveText', label: 'Closings for 4–5 stars with text' },
  { key: 'positiveRatingOnly', label: 'Closings for 4–5 stars without text' },
  { key: 'threeStar', label: 'Closings for 3 stars' },
  { key: 'negative', label: 'Closings for 1–2 stars' },
  { key: 'contactSentences', label: 'Contact sentences' },
  { key: 'positiveSignOff', label: 'Positive sign-off words' },
  { key: 'negativeSignOff', label: 'Negative sign-off words' },
]

const lines = (values: readonly string[]) => values.join('\n')

export function initialVoiceDraft(voice: ResolvedReplyVoice): VoiceDraft {
  const lists = Object.fromEntries(
    BUILTIN_REPLY_VOICE_LANGUAGE_GROUPS.map((language) => {
      const locale = voice.localized[language]
      return [
        language,
        {
          positiveText: lines(locale.closings.positiveText.value),
          positiveRatingOnly: lines(locale.closings.positiveRatingOnly.value),
          threeStar: lines(locale.closings.threeStar.value),
          negative: lines(locale.closings.negative.value),
          contactSentences: lines(locale.contactSentences.value),
          positiveSignOff: lines(locale.signOffWords.positive.value),
          negativeSignOff: lines(locale.signOffWords.negative.value),
        },
      ]
    }),
  ) as VoiceDraft['lists']
  return {
    useFirstName: voice.useFirstName.value,
    privacyMode: voice.privacyMode.value,
    positiveGreeting: voice.greetingStyle.value.positive,
    negativeGreeting: voice.greetingStyle.value.negative,
    businessName: voice.businessNameShort.value ?? '',
    signerName: voice.signerName.value ?? '',
    signerTitle: voice.signerTitle.value ?? '',
    contact: voice.contact.value ?? '',
    emojiMode: voice.emojiMode.value,
    emojiSet: voice.emojiSet.value.join(' '),
    visitWordKey: voice.visitWordKey.value,
    language: 'en-Latn',
    lists,
  }
}

function parsedVoiceLines(value: string): string[] {
  return value
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
}

function parsedEmojiSet(value: string): string[] {
  return value.trim().split(/\s+/u).filter(Boolean)
}

export function voiceDraftChanged(draft: VoiceDraft, saved: VoiceDraft): boolean {
  return JSON.stringify({ ...draft, language: saved.language }) !== JSON.stringify(saved)
}

export function emojiSetTooLarge(value: string): boolean {
  return parsedEmojiSet(value).length > 5
}

export function resolveDraftVoice(
  base: ResolvedReplyVoice,
  draft: VoiceDraft,
): ResolvedReplyVoice {
  const value = <T>(next: T) => ({ value: next, source: 'property' as const })
  const localized = Object.fromEntries(
    Object.entries(base.localized).map(([language, locale]) => {
      const lists = draft.lists[language as VoiceLanguage]
      if (!lists) return [language, locale]
      return [
        language,
        {
          ...locale,
          closings: {
            positiveText: value(parsedVoiceLines(lists.positiveText)),
            positiveRatingOnly: value(parsedVoiceLines(lists.positiveRatingOnly)),
            threeStar: value(parsedVoiceLines(lists.threeStar)),
            negative: value(parsedVoiceLines(lists.negative)),
          },
          contactSentences: value(parsedVoiceLines(lists.contactSentences)),
          signOffWords: {
            positive: value(parsedVoiceLines(lists.positiveSignOff)),
            negative: value(parsedVoiceLines(lists.negativeSignOff)),
          },
        },
      ]
    }),
  ) as ResolvedReplyVoice['localized']
  return {
    ...base,
    useFirstName: value(draft.useFirstName),
    privacyMode: value(draft.privacyMode),
    greetingStyle: value({
      positive: draft.positiveGreeting,
      negative: draft.negativeGreeting,
    }),
    businessNameShort: value(draft.businessName.trim() || null),
    signerName: value(draft.signerName.trim() || null),
    signerTitle: value(draft.signerTitle.trim() || null),
    contact: value(draft.contact.trim() || null),
    emojiMode: value(draft.emojiMode),
    emojiSet: value(draft.emojiSet.trim().split(/\s+/u).filter(Boolean).slice(0, 5)),
    visitWordKey: value(draft.visitWordKey),
    localized,
  }
}

const same = (left: unknown, right: unknown) =>
  JSON.stringify(left) === JSON.stringify(right)

type VoiceLocaleChange = NonNullable<
  NonNullable<SaveReplyVoiceInput['localized']>[VoiceLanguage]
>

function changedLines(next: string, previous: string): string[] | undefined {
  const lines = parsedVoiceLines(next)
  return same(lines, parsedVoiceLines(previous)) ? undefined : lines
}

function localizedLanguageChanges(
  next: VoiceDraft['lists'][VoiceLanguage],
  previous: VoiceDraft['lists'][VoiceLanguage],
): VoiceLocaleChange | undefined {
  const positiveText = changedLines(next.positiveText, previous.positiveText)
  const positiveRatingOnly = changedLines(
    next.positiveRatingOnly,
    previous.positiveRatingOnly,
  )
  const threeStar = changedLines(next.threeStar, previous.threeStar)
  const negative = changedLines(next.negative, previous.negative)
  const positive = changedLines(next.positiveSignOff, previous.positiveSignOff)
  const negativeSignOff = changedLines(next.negativeSignOff, previous.negativeSignOff)
  const contactSentences = changedLines(next.contactSentences, previous.contactSentences)
  const closings = {
    ...(positiveText ? { positiveText } : {}),
    ...(positiveRatingOnly ? { positiveRatingOnly } : {}),
    ...(threeStar ? { threeStar } : {}),
    ...(negative ? { negative } : {}),
  }
  const signOffWords = {
    ...(positive ? { positive } : {}),
    ...(negativeSignOff ? { negative: negativeSignOff } : {}),
  }
  const locale: VoiceLocaleChange = {
    ...(Object.keys(closings).length > 0 ? { closings } : {}),
    ...(contactSentences ? { contactSentences } : {}),
    ...(Object.keys(signOffWords).length > 0 ? { signOffWords } : {}),
  }
  return Object.keys(locale).length > 0 ? locale : undefined
}

function localizedChanges(
  draft: VoiceDraft,
  saved: VoiceDraft,
): SaveReplyVoiceInput['localized'] {
  const changed: NonNullable<SaveReplyVoiceInput['localized']> = {}
  for (const language of BUILTIN_REPLY_VOICE_LANGUAGE_GROUPS) {
    const locale = localizedLanguageChanges(draft.lists[language], saved.lists[language])
    if (locale) changed[language] = locale
  }
  return Object.keys(changed).length > 0 ? changed : undefined
}

function draftSettings(draft: VoiceDraft): ReplyVoiceSettings {
  const visitWordKey = (
    ['visit', 'stay', 'appointment', 'meal', 'trip', 'session'] as const
  ).find((word) => word === draft.visitWordKey)
  return {
    useFirstName: draft.useFirstName,
    privacyMode: draft.privacyMode,
    greetingStyle: {
      positive: draft.positiveGreeting,
      negative: draft.negativeGreeting,
    },
    businessNameShort: draft.businessName.trim() || null,
    signerName: draft.signerName.trim() || null,
    signerTitle: draft.signerTitle.trim() || null,
    contact: draft.contact.trim() || null,
    emojiMode: draft.emojiMode,
    emojiSet: parsedEmojiSet(draft.emojiSet),
    visitWordKey: visitWordKey ?? 'visit',
  }
}

type VoiceChanges = Pick<SaveReplyVoiceInput, 'set' | 'reset' | 'localized'>

function voiceChanges(draft: VoiceDraft, saved: VoiceDraft): VoiceChanges {
  const next = draftSettings(draft)
  const previous = draftSettings(saved)
  const set: SaveReplyVoiceInput['set'] = {}
  const nullable = new Set<ReplyVoiceField>([
    'businessNameShort',
    'signerName',
    'signerTitle',
    'contact',
  ])
  for (const field of Object.keys(next) as ReplyVoiceField[]) {
    if (field === 'emojiSet' && next.emojiMode === 'off') continue
    if (same(next[field], previous[field])) continue
    // A cleared contact or signer is an explicit blank: at a property it must not
    // fall back to the account's value.
    ;(set as Record<ReplyVoiceField, unknown>)[field] = nullable.has(field)
      ? (next[field] ?? null)
      : next[field]
  }
  const localized = localizedChanges(draft, saved)
  return { set, reset: [], ...(localized ? { localized } : {}) }
}

// The account page edits style only. Keep property details out of its request
// even if a future editor accidentally populates those inputs.
export function accountStyleChanges(
  account: Pick<AccountReplyVoice, 'version' | 'propertiesRevision'>,
  draft: VoiceDraft,
  saved: VoiceDraft,
): SaveAccountReplyVoice {
  const { set, localized } = voiceChanges(draft, saved)
  const {
    businessNameShort: _name,
    contact: _contact,
    signerName: _signer,
    signerTitle: _title,
    ...style
  } = set
  return {
    set: style,
    ...(localized ? { localized } : {}),
    expectedVersion: account.version,
    expectedPropertiesRevision: account.propertiesRevision,
    confirmAccountDefaults: true,
  }
}

/** The ordinary save: only the fields edited here, written at this property. */
export function propertyVoiceSaveInput(
  propertyId: string,
  draft: VoiceDraft,
  saved: VoiceDraft,
  library: ReplyLibraryDto,
): SaveReplyVoiceInput {
  return {
    propertyId,
    scope: 'property',
    ...voiceChanges(draft, saved),
    expectedVersion: library.voiceVersion.property,
  }
}

/**
 * The deliberate account save. Only the confirmed Account defaults action calls
 * this: the confirmation flag is what lets the server write account scope.
 */
export function accountDefaultsSaveInput(
  propertyId: string,
  draft: VoiceDraft,
  saved: VoiceDraft,
  library: ReplyLibraryDto,
): SaveReplyVoiceInput {
  return {
    propertyId,
    scope: 'account',
    ...voiceChanges(draft, saved),
    expectedVersion: library.voiceVersion.account,
    confirmAccountDefaults: true,
  }
}

/** Whether a save would write anything, at a property or (with no `reset`) for the account. */
export function voiceSaveHasChanges({
  set,
  reset = [],
  localized,
}: Pick<SaveReplyVoiceInput, 'set' | 'localized'> &
  Partial<Pick<SaveReplyVoiceInput, 'reset'>>): boolean {
  return Object.keys(set).length > 0 || reset.length > 0 || localized !== undefined
}

type DraftScalarKey = Exclude<keyof VoiceDraft, 'lists' | 'language'>

/**
 * Moves an open draft onto newly read settings. A field the admin edited keeps
 * the edit; every untouched field takes the newer saved value. The admin still
 * reviews and saves the result: nothing here writes.
 */
export function rebaseVoiceDraft(
  draft: VoiceDraft,
  previous: VoiceDraft,
  next: VoiceDraft,
): Readonly<{ draft: VoiceDraft; saved: VoiceDraft }> {
  const pick = <T>(edited: T, before: T, after: T): T =>
    same(edited, before) ? after : edited
  const scalars = Object.fromEntries(
    (Object.keys(next) as (keyof VoiceDraft)[])
      .filter((key): key is DraftScalarKey => key !== 'lists' && key !== 'language')
      .map((key) => [key, pick(draft[key], previous[key], next[key])]),
  ) as Pick<VoiceDraft, DraftScalarKey>
  const lists = Object.fromEntries(
    BUILTIN_REPLY_VOICE_LANGUAGE_GROUPS.map((language) => [
      language,
      Object.fromEntries(
        WORDING_LISTS.map(({ key }) => [
          key,
          pick(
            draft.lists[language][key],
            previous.lists[language][key],
            next.lists[language][key],
          ),
        ]),
      ),
    ]),
  ) as VoiceDraft['lists']
  return { saved: next, draft: { ...scalars, language: draft.language, lists } }
}

export const OWNED_FIELD_LABEL: Readonly<Record<ReplyVoiceField, string>> = {
  useFirstName: 'First-name greeting',
  privacyMode: 'Health privacy mode',
  greetingStyle: 'Greetings',
  businessNameShort: 'Short name for signatures',
  signerName: 'Signer',
  signerTitle: 'Signer title',
  contact: 'Contact',
  emojiMode: 'Emoji',
  emojiSet: 'Emoji choice',
  visitWordKey: 'Visit word',
}

/** The values this property sets itself, which account defaults do not reach. */
export function propertyOwnedVoiceFields(
  voice: ResolvedReplyVoice,
  styleOnly = false,
): readonly string[] {
  const fields = (Object.keys(OWNED_FIELD_LABEL) as ReplyVoiceField[])
    .filter(
      (field) =>
        voice[field].source === 'property' &&
        (!styleOnly ||
          !['businessNameShort', 'signerName', 'signerTitle', 'contact'].includes(field)),
    )
    .map((field) => OWNED_FIELD_LABEL[field])
  const languages = BUILTIN_REPLY_VOICE_LANGUAGE_GROUPS.filter((language) => {
    const locale = voice.localized[language]
    return [
      ...Object.values(locale.closings),
      locale.contactSentences,
      locale.signOffWords.positive,
      locale.signOffWords.negative,
    ].some(({ source }) => source === 'property')
  }).map((language) => `${voiceLanguageLabel(language)} wording`)
  return [...fields, ...languages]
}

/** Plain names of what a save changes, for the account confirmation. */
export function changedVoiceLabels(
  input: Pick<SaveReplyVoiceInput, 'set' | 'localized'>,
): readonly string[] {
  const fields = (Object.keys(OWNED_FIELD_LABEL) as ReplyVoiceField[])
    .filter((field) => Object.hasOwn(input.set, field))
    .map((field) => OWNED_FIELD_LABEL[field])
  const languages = BUILTIN_REPLY_VOICE_LANGUAGE_GROUPS.filter(
    (language) => input.localized?.[language] !== undefined,
  ).map((language) => `${voiceLanguageLabel(language)} wording`)
  return [...fields, ...languages]
}

/** Show the submitted fields only. A greeting is stored as a pair but reviewed per rating. */
export function accountVoiceDiff(
  { set, localized }: SaveAccountReplyVoice,
  draft: VoiceDraft,
  saved: VoiceDraft,
) {
  const changes: { label: string; from: string; to: string }[] = []
  const add = (label: string, value: (current: VoiceDraft) => string) => {
    const from = value(saved).trim()
    const to = value(draft).trim()
    if (from !== to) changes.push({ label, from: from || 'None', to: to || 'None' })
  }
  if (set.useFirstName !== undefined)
    add('Greet by first name', (voice) => (voice.useFirstName ? 'On' : 'Off'))
  if (set.privacyMode !== undefined)
    add('Health business privacy mode', (voice) => (voice.privacyMode ? 'On' : 'Off'))
  if (set.greetingStyle) {
    const greeting = (value: string) =>
      GREETINGS.find((item) => item.value === value)?.label ?? value
    add('Greeting for 4–5 stars', (voice) => greeting(voice.positiveGreeting))
    add('Greeting for 1–3 stars', (voice) => greeting(voice.negativeGreeting))
  }
  if (set.emojiMode)
    add('Emoji', (voice) => (voice.emojiMode === 'off' ? 'Off' : 'In positive replies'))
  if (set.emojiSet) add('Emoji choices', (voice) => voice.emojiSet)
  if (set.visitWordKey) add('Word for a visit', (voice) => voice.visitWordKey)
  for (const { value: language, label } of VOICE_LANGUAGES) {
    if (!localized?.[language]) continue
    for (const item of WORDING_LISTS)
      add(label + ' · ' + item.label, (voice) =>
        parsedVoiceLines(voice.lists[language][item.key]).join('\n'),
      )
  }
  return changes
}
