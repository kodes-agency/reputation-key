import type { BindPreparedCapacity } from '#/shared/ai-provider-control/contracts'
import type { OrganizationId, PropertyId, UserId } from '#/shared/domain/ids'
import type { AiAdmissionLane, AiAdmissionScope } from '../domain/admission-lanes'

export type BindAdmissionExecution = (
  operationId: string,
  permitId: string,
) => BindPreparedCapacity

export type AiAdmissionClaim =
  | Readonly<{
      ok: true
      admissionId: string
      expiresAtEpochMillis: number
      /** Only when the account counter actually held weight for this bound. */
      latestDispatchEpochMillis?: number
      /** Local capability for exactly one prepared request, never transport data. */
      bindExecution?: BindAdmissionExecution
    }>
  | Readonly<{
      ok: false
      /** Our own capacity is in use; nothing was consumed by asking. */
      code: 'admission_busy'
      retryAfterEpochMillis: number
      /**
       * The widest scope that refused (global, then organization, then
       * property); background-draft actor and Organization caps count as
       * organization. Callers wait on that scope, not on the whole lane.
       */
      scope: AiAdmissionScope
    }>
  | Readonly<{
      ok: false
      /** The admission store could not answer; fail closed. */
      code: 'admission_unavailable'
    }>

/**
 * One atomic admission for a provider-bound AI call. It is taken before the
 * operation's execution attempt is claimed, so a busy answer is never an
 * attempt, and it checks every scope of the lane in one step, so a denial
 * consumes capacity in none of them.
 */
export type AiAdmissionPort = Readonly<{
  acquire(
    input: Readonly<{
      organizationId: OrganizationId
      propertyId: PropertyId
      lane: AiAdmissionLane
      nowEpochMillis: number
      /** Slots that must remain free in every rate scope after this admission. */
      headroom?: number
      /** Trusted drafting use case only; adds actor/Organization draft caps atomically. */
      backgroundDraftActorUserId?: UserId
      /**
       * The registered operation profile and provider deployment this call is
       * sent under, both or neither. Server-supplied: the adapter resolves the
       * weight, role and linked writer from them, never from the caller. A
       * profile other than today's legacy ones is refused unless the adapter
       * was given a trial policy that names it.
       */
      operationProfileVersion?: string
      providerDeploymentProfileVersion?: string
      /**
       * The last instant the provider send may start, from the verified profile
       * and the original request deadline. Required for new stage work, which
       * is refused once it has passed; the account weight is held until one
       * minute after it.
       */
      latestDispatchEpochMillis?: number
      /** Opaque, server-scoped SHA-256 (64 lowercase hex) naming one user action. */
      actionKey?: string
      /** The action was already admitted interactively (its durable first stage). */
      actionAlreadyAdmitted?: boolean
    }>,
  ): Promise<AiAdmissionClaim>
  release(
    input: Readonly<{
      admissionId: string
      /**
       * Under a trial policy only: proof the call was never sent frees its
       * account weight; a confirmed send time holds it until a minute after
       * that send. Omitted (or ambiguous) keeps the full bound.
       */
      dispatch?: AiAdmissionDispatchOutcome
    }>,
  ): Promise<void>
}>

export type AiAdmissionDispatchOutcome =
  | 'not_sent'
  | Readonly<{ sentAtEpochMillis: number }>
