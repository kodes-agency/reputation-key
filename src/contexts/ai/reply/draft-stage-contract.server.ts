/** Pure types and boundary checks for the draft stage owner. No I/O and no clock. */

export type DraftStageClock = Readonly<{
  now(): number
  /** Runs `fn` once after `ms`; the returned function cancels it. */
  schedule(ms: number, fn: () => void): () => void
}>

export type DraftStageLane = 'background' | 'interactive'

/** The control states a subscriber may see. No count of other subscribers. */
export type DraftStageControlState =
  | 'attached'
  | 'promoted'
  | 'detached'
  | 'template_available'
  | 'in_progress'
  | 'unavailable'

export type DraftStageAck = Readonly<{
  nonce: string
  generation: number
  state: DraftStageControlState
}>

export type DraftStageEndReason =
  | 'cancelled'
  | 'deferred'
  | 'unavailable'
  | 'stale'
  | 'expired'

export type DraftStageOutcome = Readonly<{
  endState: 'delivered_writer' | 'delivered_local' | 'unavailable' | 'cancelled'
  endReason: DraftStageEndReason | null
  joined: boolean
  handoff: boolean
  startedAtEpochMillis: number
  endedAtEpochMillis: number
}>

/** One subscriber channel. Calls never throw into the owner. */
export type DraftStageSink<R, P> = Readonly<{
  progress(event: P): void
  control(ack: DraftStageAck): void
  /** A closed transport can explicitly decline the event. */
  terminal(result: R): unknown
  close(): void
}>

export type DraftStageAdmission<T> = Readonly<{
  acquire(lane: DraftStageLane): Promise<T | null>
  /** Called when the commit recheck refuses a granted claim; nothing was sent. */
  release(claim: T): Promise<void>
}>

export type DraftStageAdmitted<T> =
  | Readonly<{ status: 'admitted'; lane: DraftStageLane; claim: T }>
  | Readonly<{ status: 'stopped'; reason: DraftStageEndReason }>

/** The protected context a producer receives. It cannot see subscribers. */
export type DraftStageControl<R, P> = Readonly<{
  signal: AbortSignal
  deadlineEpochMillis: number
  progress(event: P): void
  admit<T>(admission: DraftStageAdmission<T>): Promise<DraftStageAdmitted<T>>
  /** The point of no return before a send; `false` means release as not sent. */
  canSend(): boolean
  dispatch(): boolean
  /** After the dispatched stage's accounting is written. */
  settled(): void
  /** Waits for a position-zero choice. Hold no lane while this is pending. */
  offerTemplate(): Promise<boolean>
  end(reason: DraftStageEndReason): R
}>

export type DraftStageProducer<R, P> = (control: DraftStageControl<R, P>) => Promise<R>

export type DraftStageStart<R, P> = Readonly<{
  key: string
  /** A digest of the complete scope: actor, organisation, property, review, revision. */
  scope: string
  lane: DraftStageLane
  deadlineEpochMillis: number
  nonce: string
  sink: DraftStageSink<R, P>
  /** Current access, source and inputs. Called before attachment, work and delivery. */
  revalidate: () => Promise<boolean>
  produce: DraftStageProducer<R, P>
  onOutcome?: (outcome: DraftStageOutcome) => void
}>

export type DraftStageCommand<R, P> =
  | Readonly<{
      kind: 'join'
      nonce: string
      explicit: boolean
      sink: DraftStageSink<R, P>
    }>
  | Readonly<{
      kind: 'reattach'
      nonce: string
      generation: number
      sink: DraftStageSink<R, P>
    }>
  | Readonly<{
      kind: 'promote' | 'detach' | 'disconnect'
      nonce: string
      generation: number
    }>
  | Readonly<{
      kind: 'choose_template'
      nonce: string
      generation: number
      position: number
    }>

export type DraftStageOwnersConfig<R, P> = Readonly<{
  clock: DraftStageClock
  end: (reason: DraftStageEndReason) => R
  /** Classifies a terminal result; `null` is an end without a preview. */
  delivery: (result: R) => 'writer' | 'local' | null
  progress: Readonly<{ awaitingClick: P; templateChoice: P }>
  limits?: Partial<DraftStageLimits>
}>

export type DraftStageOwners<R, P> = Readonly<{
  start(input: DraftStageStart<R, P>): Promise<DraftStageAck>
  command(
    key: string,
    scope: string,
    command: DraftStageCommand<R, P>,
  ): Promise<DraftStageAck>
  isActive(key: string): boolean
}>

export type DraftStageLimits = Readonly<{
  owners: number
  subscribers: number
  reattachMillis: number
  clickWaitMillis: number
}>

export const DEFAULT_LIMITS: DraftStageLimits = {
  owners: 256,
  subscribers: 8,
  reattachMillis: 4_000,
  clickWaitMillis: 4_000,
}
export const DRAFT_STAGE_NONCE = /^[A-Za-z0-9_-]{16,128}$/
export const MAX_KEY_LENGTH = 512

export const validText = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= max

const validGeneration = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) >= 1

export function validCommand<R, P>(command: DraftStageCommand<R, P>): boolean {
  if (!command || !DRAFT_STAGE_NONCE.test(String(command.nonce))) return false
  switch (command.kind) {
    case 'join':
      return typeof command.explicit === 'boolean' && !!command.sink
    case 'reattach':
      return validGeneration(command.generation) && !!command.sink
    case 'promote':
    case 'detach':
    case 'disconnect':
      return validGeneration(command.generation)
    case 'choose_template':
      return validGeneration(command.generation) && Number.isSafeInteger(command.position)
    default:
      return false
  }
}
