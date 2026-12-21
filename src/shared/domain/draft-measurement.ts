/** Advisory scalars only. Text and fingerprints never cross this boundary. */
export type DraftEditMetric = Readonly<{
  generationId: string | null
  replyId: string
  replyRevision: number
  distance: number | null
}>
/** Legacy (v1/v2) event, addressed by the generation the browser was handed. */
export type DraftMeasurementEvent = Readonly<{
  generationId: string
  baseReplyRevision: number
  event: 'shown' | 'dismissed' | 'superseded' | 'draft' | 'try_again' | 'shorter' | 'tone'
}>
export const DRAFT_REQUEST_EVENTS = ['shown', 'superseded', 'dismissed', 'undo'] as const
/** v3 event, addressed only by the request key the browser already holds. */
export type DraftRequestMeasurementEvent = Readonly<{
  version: 'v3'
  requestKey: string
  event: (typeof DRAFT_REQUEST_EVENTS)[number]
}>
export type AnyDraftMeasurementEvent =
  | DraftMeasurementEvent
  | DraftRequestMeasurementEvent

export function isDraftRequestMeasurementEvent(
  event: AnyDraftMeasurementEvent,
): event is DraftRequestMeasurementEvent {
  return 'version' in event && event.version === 'v3'
}

export type DraftIntent = 'explicit' | 'background'
export type DraftTrigger = 'draft' | 'try_again' | 'shorter' | 'tone'
export type DraftAction = Readonly<{ intent: DraftIntent; trigger: DraftTrigger }>

export type DraftGenerationMeasurement = Readonly<{
  organizationId: string
  propertyId: string
  reviewId: string
  actorUserId: string
  requestKey: string
  intent: DraftIntent
  trigger: DraftTrigger
  contract: 'v1' | 'v2'
  outcome: 'ready' | 'refused'
  refusalCode: string | null
  case: string | null
  latencyMs: number
}>

/**
 * One v3 provider generation. Scope is the caller's, checked against the writer
 * operation; request key, base revision, tone and language come from that
 * operation. No rating, case or text is accepted.
 */
export type DraftWriterMeasurement = Readonly<{
  organizationId: string
  propertyId: string
  reviewId: string
  actorUserId: string
  /** The original `write` stage operation, never a classifier or repair. */
  writerOperationId: string
  action: DraftAction
  outcome: 'ready' | 'refused'
  refusalCode: string | null
  latencyMs: number
}>

/** What the server itself knows about the request that started a v3 writer. */
export type DraftActionFacts = Readonly<{
  admission: 'interactive' | 'background'
  shorter: boolean
  /** A one-time scenario override. */
  override: boolean
  /** An explicit change of target language that asked for a new draft. */
  languageChanged: boolean
  /** A deliberate tone action. */
  tone: boolean
  /** The browser's claim; only Try again versus draft is taken from it. */
  requested?: DraftTrigger
}>

/** Derives the initiating action on the server; the claim never outranks facts. */
export function draftAction(facts: DraftActionFacts): DraftAction {
  if (facts.admission === 'background') return { intent: 'background', trigger: 'draft' }
  const trigger: DraftTrigger = facts.shorter
    ? 'shorter'
    : facts.override || facts.languageChanged
      ? 'draft'
      : facts.tone
        ? 'tone'
        : facts.requested === 'try_again'
          ? 'try_again'
          : 'draft'
  return { intent: 'explicit', trigger }
}

/**
 * The browser's distance counts only for the live generation and the exact
 * predecessor pair it was measured on; anything else is unknown, never zero.
 */
export function acceptedEditDistance(
  metric: DraftEditMetric | undefined,
  before: Readonly<{ id: string; stateRevision: number }>,
  generationId: string | null,
): number | null {
  if (!metric || generationId === null || metric.generationId !== generationId)
    return null
  if (metric.replyId !== before.id || metric.replyRevision !== before.stateRevision)
    return null
  const { distance } = metric
  return typeof distance === 'number' &&
    Number.isFinite(distance) &&
    distance >= 0 &&
    distance <= 1
    ? distance
    : null
}
