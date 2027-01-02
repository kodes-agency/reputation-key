import type { CurrentMerchantAiCapability } from '#/contexts/identity/public-api'
import {
  DEFAULT_INBOX_HISTORY,
  type InboxHistoryChoice,
} from '#/contexts/property/profile/inbox-history.contracts'
import { suggestedReplyLanguageForCountry } from '#/shared/reply-library/country-reply-language'
import type {
  ResolvedReplyVoice,
  GreetingStyle,
} from '#/shared/reply-library/reply-voice'

/**
 * What the "Set up properties" step knows about one Property the import
 * produced: only the facts its questions (decision 2, the public display name
 * and the Inbox start) depend on.
 */
export type SetupPropertyFacts = Readonly<{
  propertyId: string
  propertyName: string
  /** The name AI reply drafts and the guest portal use; null when none is set. */
  publicDisplayName: string | null
  /** A person saved the public display name; an automatic one is still asked. */
  publicDisplayNameConfirmed: boolean
  /** False when nobody said yet how far back the Inbox goes; only then it is asked. */
  inboxHistoryChosen?: boolean
  countryCode: string | null
  /** The confirmed default reply language, or null when none is set yet. */
  replyLanguage: string | null
  /** AI is enabled or consciously deferred: the AI decision is made. */
  aiDecided: boolean
  aiNeedsGoogle?: boolean
  managerRevision?: number
  managerIds: readonly string[]
  eligibleManagerIds: readonly string[]
  replyVoiceConfigured?: boolean
  replyVoice?: ResolvedReplyVoice
  replyVoiceVersion?: Readonly<{ account: number; property: number }>
}>

/**
 * Public display name: what the merchant typed, by property. A property with
 * no entry, or only spaces, keeps the name it already has.
 */
export type DisplayNameAnswer = Readonly<{
  names: Readonly<Record<string, string>>
}>

/** How far back the Inbox goes: one choice, or one per property. */
export type InboxStartAnswer = Readonly<{
  applyToAll: boolean
  history: InboxHistoryChoice
  /** Per-property picks, used when `applyToAll` is off. */
  overrides: Readonly<Record<string, InboxHistoryChoice>>
}>

/** Reply language: every property's suggestion, or languages the merchant picked. */
export type LanguageAnswer =
  | Readonly<{ kind: 'suggested' }>
  | Readonly<{
      kind: 'chosen'
      applyToAll: boolean
      language: string
      /** Per-property picks, used when `applyToAll` is off. */
      overrides: Readonly<Record<string, string>>
    }>

export type ManagerAnswer = Readonly<{
  applyToAll: boolean
  managerIds: readonly string[]
  /** Per-property picks, used when `applyToAll` is off. */
  overrides: Readonly<Record<string, readonly string[]>>
}>

export type AiAnswer =
  | Readonly<{
      kind: 'enable'
      capabilities: readonly CurrentMerchantAiCapability[]
      applyToAll: boolean
      /** With `applyToAll` off: properties answered "not now" individually. */
      excluded: readonly string[]
    }>
  | Readonly<{ kind: 'defer' }>

export type ReplyVoiceAnswer = Readonly<{
  useFirstName: boolean
  signerName: string
  signerTitle: string
  contact: string
  emojiMode: 'off' | 'positive'
  greeting?: GreetingStyle
}>

/**
 * A skipped question is null: its step stays pending on every property, except
 * the reply voice, which then follows the account.
 */
export type SetupAnswers = Readonly<{
  displayName: DisplayNameAnswer | null
  /** No step waits for this one: skipped, the 30 days of the import apply. */
  inboxStart?: InboxStartAnswer | null
  language: LanguageAnswer | null
  managers: ManagerAnswer | null
  ai: AiAnswer | null
  replyVoice?: Readonly<Record<string, ReplyVoiceAnswer>> | null
}>

export type PropertySetupPlan = Readonly<{
  propertyId: string
  propertyName: string
  /** Null writes nothing: already confirmed, or the question was skipped. */
  displayName: string | null
  inboxHistory?: InboxHistoryChoice | null
  /** Null writes nothing: already set, or the question was skipped. */
  language: string | null
  managerIds: readonly string[] | null
  ai: 'enable' | 'defer' | null
  replyVoice?: ReplyVoiceAnswer | null
  replyVoiceExpectedVersion?: number
  replyVoiceScope?: 'property'
}>

export type SetupPlan = Readonly<{
  properties: readonly PropertySetupPlan[]
  /** The capability set of the one consent ceremony; empty when nothing enables. */
  aiCapabilities: readonly CurrentMerchantAiCapability[]
}>

/** Asked until a person saves a name; the automatic one works meanwhile. */
export function propertiesAskedDisplayName(
  facts: readonly SetupPropertyFacts[],
): readonly SetupPropertyFacts[] {
  return facts.filter((property) => !property.publicDisplayNameConfirmed)
}

/** The name a property already has, or its own name when it has none. */
export function suggestedDisplayNameFor(property: SetupPropertyFacts): string {
  return property.publicDisplayName ?? property.propertyName
}

export function propertiesAskedInboxStart(
  facts: readonly SetupPropertyFacts[],
): readonly SetupPropertyFacts[] {
  return facts.filter((property) => property.inboxHistoryChosen === false)
}

export function propertiesAskedLanguage(
  facts: readonly SetupPropertyFacts[],
): readonly SetupPropertyFacts[] {
  return facts.filter((property) => property.replyLanguage === null)
}

/** A property with no eligible manager cannot be answered here. */
export function propertiesAskedManagers(
  facts: readonly SetupPropertyFacts[],
): readonly SetupPropertyFacts[] {
  return facts.filter(
    (property) =>
      property.managerIds.length === 0 && property.eligibleManagerIds.length > 0,
  )
}

export function propertiesAskedAi(
  facts: readonly SetupPropertyFacts[],
): readonly SetupPropertyFacts[] {
  return facts.filter((property) => !property.aiDecided)
}

export function propertiesAskedReplyVoice(facts: readonly SetupPropertyFacts[]) {
  return facts.filter((property) => property.replyVoiceConfigured === false)
}

export function suggestedLanguageFor(property: SetupPropertyFacts): string {
  return suggestedReplyLanguageForCountry(property.countryCode)
}

/** Managers eligible for every property, in the order of the first one. */
export function managersEligibleForAll(
  properties: readonly SetupPropertyFacts[],
): readonly string[] {
  const [first, ...rest] = properties
  if (!first) return []
  return first.eligibleManagerIds.filter((userId) =>
    rest.every((property) => property.eligibleManagerIds.includes(userId)),
  )
}

/** Decision 2: the importing admin is the default manager where eligible. */
export function defaultManagerIds(
  properties: readonly SetupPropertyFacts[],
  viewerUserId: string,
): readonly string[] {
  return managersEligibleForAll(properties).includes(viewerUserId) ? [viewerUserId] : []
}

export function initialReplyVoice(voice: ResolvedReplyVoice): ReplyVoiceAnswer {
  return {
    useFirstName: voice.useFirstName.value,
    signerName: voice.signerName.value ?? '',
    signerTitle: voice.signerTitle.value ?? '',
    contact: voice.contact.value ?? '',
    emojiMode: voice.emojiMode.value,
  }
}

export type SetupFocus = 'ai' | 'style' | 'alerts'

/** Only the task under review can contribute writes, even for a defaulted answer. */
export function answersForTask(
  answers: SetupAnswers,
  focus: SetupFocus | undefined,
): SetupAnswers {
  if (!focus) return answers
  return {
    displayName: null,
    inboxStart: null,
    language: focus === 'style' ? answers.language : null,
    replyVoice: focus === 'style' ? (answers.replyVoice ?? null) : null,
    ai: focus === 'ai' ? answers.ai : null,
    managers: focus === 'alerts' ? answers.managers : null,
  }
}

export function initialSetupAnswers(
  facts: readonly SetupPropertyFacts[],
  viewerUserId: string,
): SetupAnswers {
  const managerProperties = propertiesAskedManagers(facts)
  const managerIds = defaultManagerIds(managerProperties, viewerUserId)
  return {
    displayName: propertiesAskedDisplayName(facts).length > 0 ? { names: {} } : null,
    inboxStart:
      propertiesAskedInboxStart(facts).length > 0
        ? { applyToAll: true, history: DEFAULT_INBOX_HISTORY, overrides: {} }
        : null,
    language: propertiesAskedLanguage(facts).length > 0 ? { kind: 'suggested' } : null,
    managers:
      managerProperties.length > 0 && managerIds.length > 0
        ? { applyToAll: true, managerIds, overrides: {} }
        : null,
    ai: null,
    replyVoice:
      propertiesAskedReplyVoice(facts).length > 0
        ? Object.fromEntries(
            propertiesAskedReplyVoice(facts).flatMap((fact) =>
              fact.replyVoice
                ? [[fact.propertyId, initialReplyVoice(fact.replyVoice)]]
                : [],
            ),
          )
        : null,
  }
}

function plannedDisplayName(
  property: SetupPropertyFacts,
  answer: DisplayNameAnswer | null,
): string | null {
  if (answer === null || property.publicDisplayNameConfirmed) return null
  return answer.names[property.propertyId]?.trim() || suggestedDisplayNameFor(property)
}

function plannedInboxHistory(
  property: SetupPropertyFacts,
  answer: InboxStartAnswer | null | undefined,
): InboxHistoryChoice | null {
  if (!answer || property.inboxHistoryChosen !== false) return null
  if (answer.applyToAll) return answer.history
  return answer.overrides[property.propertyId] ?? answer.history
}

function plannedLanguage(
  property: SetupPropertyFacts,
  answer: LanguageAnswer | null,
): string | null {
  if (answer === null || property.replyLanguage !== null) return null
  if (answer.kind === 'suggested') return suggestedLanguageFor(property)
  if (answer.applyToAll) return answer.language
  return answer.overrides[property.propertyId] ?? answer.language
}

function plannedManagers(
  property: SetupPropertyFacts,
  answer: ManagerAnswer | null,
): readonly string[] | null {
  if (answer === null || property.managerIds.length > 0) return null
  const picked = answer.applyToAll
    ? answer.managerIds
    : (answer.overrides[property.propertyId] ?? answer.managerIds)
  const eligible = picked.filter((userId) => property.eligibleManagerIds.includes(userId))
  return eligible.length > 0 ? eligible : null
}

function plannedAi(
  property: SetupPropertyFacts,
  answer: AiAnswer | null,
): 'enable' | 'defer' | null {
  if (answer === null || property.aiDecided) return null
  if (answer.kind === 'defer') return 'defer'
  if (answer.capabilities.length === 0) return null
  return !answer.applyToAll && answer.excluded.includes(property.propertyId)
    ? 'defer'
    : 'enable'
}

/** Resolve the answers into the writes each property receives. */
export function buildSetupPlan(
  facts: readonly SetupPropertyFacts[],
  answers: SetupAnswers,
): SetupPlan {
  const properties = facts.map((property) => {
    // Import configures a named location. Only the account settings page can
    // change the default for other locations, even on the first import.
    const replyVoice =
      property.replyVoiceConfigured === false
        ? answers.replyVoice?.[property.propertyId]
        : null
    const inboxHistory = plannedInboxHistory(property, answers.inboxStart)
    return {
      propertyId: property.propertyId,
      propertyName: property.propertyName,
      displayName: plannedDisplayName(property, answers.displayName),
      ...(inboxHistory ? { inboxHistory } : {}),
      language: plannedLanguage(property, answers.language),
      managerIds: plannedManagers(property, answers.managers),
      ai: plannedAi(property, answers.ai),
      ...(replyVoice
        ? {
            replyVoice,
            replyVoiceExpectedVersion: property.replyVoiceVersion?.property ?? 0,
            replyVoiceScope: 'property' as const,
          }
        : {}),
    }
  })
  const enables = properties.some((property) => property.ai === 'enable')
  return {
    properties,
    aiCapabilities:
      enables && answers.ai?.kind === 'enable' ? answers.ai.capabilities : [],
  }
}

/** The properties the consent ceremony covers, in import order. */
export function aiEnabledProperties(plan: SetupPlan): readonly PropertySetupPlan[] {
  return plan.properties.filter((property) => property.ai === 'enable')
}
