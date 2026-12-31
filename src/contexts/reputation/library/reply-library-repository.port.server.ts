import type { LibraryOptionSet } from './library-rotation.server'
import type { Reply, Review } from '../domain/review-types'
import type { DraftWriteGuard } from '../replies/reply-repository.port.server'
import type { AiFrameReservation } from './ai-reply-v2-frame.server'
import type { ReplyBand } from '#/shared/reply-library/reply-voice'
import type { OrganizationId, PropertyId } from '#/shared/domain/ids'
import type {
  LocalizedReplyVoiceOverride,
  ReplyVoiceField,
  ReplyVoiceOverride,
  ReplyVoiceSettings,
} from '#/shared/reply-library/reply-voice'
import type { ReviewTopicV3 } from '#/shared/analysis/review-topic-taxonomy'
import type { AccountReplyVoice, ReplyLibraryRef, ReplyLibraryScope } from './contracts'
import type { Tx } from '#/shared/outbox/commit'
import type { ScenarioState } from '#/shared/reply-library/scenario-settings'
import type { ScenarioCommand, ScenarioResult } from './scenario-voice.contracts'
import type { PortalAiReplyBrandProfilePublicApi } from '#/contexts/portal/public-api'
import type { ReplyWebCredentials } from '#/shared/reply/reply-web-credential.server'

export type ScenarioActor = Readonly<{
  organizationId: OrganizationId
  propertyId: PropertyId
  actorId: string
}>
export type ScenarioCommandRequest = ScenarioActor & { command: ScenarioCommand }
export type ScenarioVoiceAuthority = Readonly<{
  /** Pre-release B v1 receipts; unused once `settingsCredentials` is passed. */
  confirmationKey: Uint8Array
  /**
   * Sealed settings-v1 confirmations from the web credential service. Omitted:
   * pre-release v1 receipts. Null: after cutover with web keys missing, so
   * previews and saves end in a safe conflict. Present: settings-v1 only.
   */
  settingsCredentials?: ReplyWebCredentials | null
  appliesTo?: import('../replies/reply-editor-inputs.contracts').ReplyDeliveryScope
  /** Required to change account defaults without an anchor property. */
  authorizeAccount?: (
    tx: Tx,
    actor: Pick<ScenarioActor, 'organizationId' | 'actorId'>,
  ) => Promise<boolean>
  authorize: (
    tx: Tx,
    actor: ScenarioActor,
    at: Date,
    permission?: 'reply_library.manage' | 'reply.manage',
  ) => Promise<boolean>
  readBrand: PortalAiReplyBrandProfilePublicApi['readCurrentAiReplyBrandProfile']
}>

export type StoredReplyVoice = ReplyVoiceOverride &
  Readonly<{
    organizationId: OrganizationId
    propertyId: PropertyId | null
    version: number
  }>

export type StoredReplyTemplateWording = Readonly<{
  key: string
  languageGroup: string
  body: string
}>

export type StoredReplyTemplate = Readonly<{
  id: string
  organizationId: OrganizationId
  propertyId: PropertyId | null
  builtinKey: string | null
  basedOnTemplateId: string | null
  basedOnBuiltinVersion: number | null
  revisionId: string
  revision: number
  revisionCreatedAt: Date
  title: string
  starsMin: number
  starsMax: number
  reviewKind: 'text' | 'rating_only'
  topic: ReviewTopicV3 | null
  wordings: readonly StoredReplyTemplateWording[]
}>

export type StoredReplyTemplateVisibility = Readonly<{
  propertyId: PropertyId | null
  ref: ReplyLibraryRef
}>

export type ReplyLibrarySnapshot = Readonly<{
  sourceEpoch?: number
  propertyName: string
  scenarioState?: ScenarioState
  defaultReplyLanguage: string | null
  accountVoice: StoredReplyVoice | null
  propertyVoice: StoredReplyVoice | null
  accountTemplates: readonly StoredReplyTemplate[]
  propertyTemplates: readonly StoredReplyTemplate[]
  visibility: readonly StoredReplyTemplateVisibility[]
}>

export type SaveReplyVoiceRecord = Readonly<{
  organizationId: OrganizationId
  inheritStyleFromVersion?: number
  set: Partial<ReplyVoiceSettings>
  reset: readonly ReplyVoiceField[]
  localized?: Partial<Record<string, LocalizedReplyVoiceOverride>>
  expectedVersion: number
  actorId: string
}> &
  (
    | Readonly<{ scope: ReplyLibraryScope; propertyId: PropertyId }>
    | Readonly<{ scope: 'account'; propertyId: null; expectedPropertiesRevision: string }>
  )

export type SaveReplyTemplateRecord = Readonly<{
  organizationId: OrganizationId
  propertyId: PropertyId
  scope: ReplyLibraryScope
  base?: ReplyLibraryRef
  templateId?: string
  title: string
  starsMin: number
  starsMax: number
  reviewKind: 'text' | 'rating_only'
  topic: ReviewTopicV3 | null
  wordings: readonly StoredReplyTemplateWording[]
  expectedVersion?: number
  actorId: string
}>

export type ReplyLibraryRepository = Readonly<{
  usesReviewedReplies?(organizationId: OrganizationId, propertyId: PropertyId): boolean
  scenarioCommand(input: ScenarioCommandRequest): Promise<ScenarioResult>
  loadSnapshot(
    organizationId: OrganizationId,
    propertyId: PropertyId,
    includeScenarios?: boolean,
  ): Promise<ReplyLibrarySnapshot | null>
  loadVoiceOverridesForShare(
    tx: Tx,
    organizationId: OrganizationId,
    propertyId: PropertyId,
  ): Promise<Readonly<{
    accountVoice: StoredReplyVoice | null
    propertyVoice: StoredReplyVoice | null
  }> | null>
  loadAccountVoice(organizationId: OrganizationId): Promise<AccountReplyVoice>
  saveVoice(input: SaveReplyVoiceRecord): Promise<StoredReplyVoice | 'version_conflict'>
  saveTemplate(
    input: SaveReplyTemplateRecord,
  ): Promise<StoredReplyTemplate | 'base_unavailable' | 'version_conflict'>
  setHidden(input: {
    organizationId: OrganizationId
    propertyId: PropertyId
    scope: ReplyLibraryScope
    ref: ReplyLibraryRef
    hidden: boolean
    actorId: string
  }): Promise<void>
  archiveCustomization(input: {
    organizationId: OrganizationId
    propertyId: PropertyId
    scope: ReplyLibraryScope
    ref: ReplyLibraryRef
    actorId: string
  }): Promise<boolean>
  reserveAiFrame(
    input: Readonly<{
      organizationId: OrganizationId
      propertyId: PropertyId
      languageGroup: string
      ratingBand: ReplyBand
      voiceDigest: string
      generationSeed: string
      nowEpochMillis: number
      keepSignOff?: number
      optionCounts: Readonly<{
        opening?: number
        closing: number
        signOff: number
        contactSentence: number
        emoji: number
      }>
    }>,
  ): Promise<AiFrameReservation | null>
  findPublishedUsage(input: {
    organizationId: OrganizationId
    propertyId: PropertyId
    set: LibraryOptionSet
  }): Promise<readonly string[]>
  findLegacyPublishedUsage?(input: {
    organizationId: OrganizationId
    propertyId: PropertyId
    templateRef?: ReplyLibraryRef
  }): Promise<
    readonly {
      wordingKey: string | null
      voiceChoices: NonNullable<Reply['voiceChoices']> | null
      publishedAt: Date
    }[]
  >
  templateLoadGuard(input: {
    actor: ScenarioActor
    review: Review
    validate: (snapshot: ReplyLibrarySnapshot, at: Date) => boolean
  }): DraftWriteGuard
  findRecentLiveReplyTexts(input: {
    organizationId: OrganizationId
    propertyId: PropertyId
    excludeReviewId: string
    limit: number
  }): Promise<readonly string[]>
}>
