import type { Redis } from 'ioredis'
import type { AiAdmissionPort, AiAdmissionClaim } from './ai-lane-admission.port.server'
import {
  AI_ADMISSION_IN_FLIGHT,
  AI_ADMISSION_LEASE_MILLIS,
  AI_ADMISSION_RATE_PER_MINUTE,
  AI_ADMISSION_RATE_WINDOW_MILLIS,
  AI_BACKGROUND_DRAFT_RATE_PER_MINUTE,
  aiAdmissionTrialPolicyProblems,
  isAiAdmissionLane,
  isAiAdmissionScope,
  isAiLegacyAdmissionProfile,
  type AiAdmissionLane,
  type AiAdmissionTrialPolicy,
} from '../domain/admission-lanes'
import {
  acquireUnderTrial,
  isValidTrialActionKey,
  settleTrialDispatch,
  startTrialObservation,
  trialAccountKeys,
  type AiTrialAccountKeys,
} from './ai-lane-admission-trial.server'

/**
 * Admit only when every scope of the lane has room, then record the admission
 * in every scope in the same call. A denial writes nothing: it only prunes
 * members that have already aged out, which changes no count a later caller
 * could observe differently. Rate sets are scored by admission time (a sliding
 * minute); in-flight sets are scored by lease expiry.
 *
 * KEYS: rate global, rate organization, rate property, in-flight global,
 *       in-flight organization, in-flight property, lease, trial epoch, optional draft actor/org rates.
 * ARGV: now, lease expiry, window, three rate caps, three in-flight caps,
 *       token, headroom, draft actor cap, draft organization cap.
 *
 * A denial also names the widest scope that refused, because the caller waits
 * differently for each: a full global lane stops all work in the lane, a full
 * organization only that organization's, a full property only that property's.
 * The rate and in-flight sets of a scope count as that scope, and the draft
 * caps count as organization. `rank` orders the scopes (3 global, 2
 * organization, 1 property) and `scopes` names them.
 */
const ACQUIRE_SCRIPT = `
local now = tonumber(ARGV[1])
local expires = tonumber(ARGV[2])
local window = tonumber(ARGV[3])
local token = ARGV[10]
local headroom = tonumber(ARGV[11])
local retryAt = 0
local denied = false
local refusedRank = 0
local scopes = {'property', 'organization', 'global'}
for i = 1, 3 do
  redis.call('ZREMRANGEBYSCORE', KEYS[i], '-inf', now - window)
  local allowed = tonumber(ARGV[3 + i]) - headroom
  local count = redis.call('ZCARD', KEYS[i])
  if allowed < 1 or count >= allowed then
    denied = true
    local freeAt = now + window
    if allowed >= 1 then
      local freeing = redis.call('ZRANGE', KEYS[i], count - allowed, count - allowed, 'WITHSCORES')
      if freeing[2] then freeAt = tonumber(freeing[2]) + window end
    end
    if freeAt > retryAt then retryAt = freeAt end
    if 4 - i > refusedRank then refusedRank = 4 - i end
  end
end
for i = 4, 6 do
  redis.call('ZREMRANGEBYSCORE', KEYS[i], '-inf', now)
  local count = redis.call('ZCARD', KEYS[i])
  if count >= tonumber(ARGV[3 + i]) then
    denied = true
    local freeAt = now + 1000
    local earliest = redis.call('ZRANGE', KEYS[i], 0, 0, 'WITHSCORES')
    if earliest[2] then freeAt = math.min(tonumber(earliest[2]), now + 5000) end
    if freeAt > retryAt then retryAt = freeAt end
    if 7 - i > refusedRank then refusedRank = 7 - i end
  end
end
for i = 9, #KEYS do
  redis.call('ZREMRANGEBYSCORE', KEYS[i], '-inf', now - window)
  local allowed = tonumber(ARGV[i + 3])
  local count = redis.call('ZCARD', KEYS[i])
  if count >= allowed then
    denied = true
    local freeing = redis.call('ZRANGE', KEYS[i], count - allowed, count - allowed, 'WITHSCORES')
    local freeAt = tonumber(freeing[2]) + window
    if freeAt > retryAt then retryAt = freeAt end
    if 2 > refusedRank then refusedRank = 2 end
  end
end
if denied then
  return {0, retryAt, scopes[refusedRank]}
end
for i = 1, 3 do
  redis.call('ZADD', KEYS[i], now, token)
  redis.call('PEXPIRE', KEYS[i], window * 2)
end
for i = 4, 6 do
  redis.call('ZADD', KEYS[i], expires, token)
  redis.call('PEXPIRE', KEYS[i], (expires - now) + window)
end
for i = 9, #KEYS do
  redis.call('ZADD', KEYS[i], now, token)
  redis.call('PEXPIRE', KEYS[i], window * 2)
end
redis.call('SET', KEYS[7], '1', 'PX', expires - now)
-- Restart the full observation interval on an unweighed admission. Keep
-- ledger and loss evidence intact so an already admitted legacy operation
-- can still prove its hold while replicas roll. Use Redis time for both paths.
if redis.call('EXISTS', KEYS[8]) == 1 then
  local clock = redis.call('TIME')
  redis.call('HSET', KEYS[8], 'since', tonumber(clock[1]) * 1000 + math.floor(tonumber(clock[2]) / 1000))
end
return {1, expires, ''}
`

/**
 * Free the in-flight slot once. A lease that already expired has had its
 * members pruned by expiry score, so a late release changes nothing.
 * KEYS: in-flight global, in-flight organization, in-flight property, lease.
 */
const RELEASE_SCRIPT = `
if redis.call('DEL', KEYS[4]) == 0 then return 0 end
redis.call('ZREM', KEYS[1], ARGV[1])
redis.call('ZREM', KEYS[2], ARGV[1])
redis.call('ZREM', KEYS[3], ARGV[1])
return 1
`

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const ORGANIZATION_ID = /^[A-Za-z0-9_.:-]{1,255}$/
const NAMESPACE = /^[a-z0-9][a-z0-9-]{0,63}$/
const TOKEN =
  /^a1\.(interactive|background)\.([0-9a-f-]{36})\.([A-Za-z0-9_-]{1,400})\.([0-9a-f-]{36})$/
const DEFAULT_NAMESPACE = 'private-beta-global-v1'

function validDraftActor(input: Parameters<AiAdmissionPort['acquire']>[0]): boolean {
  return (
    input.backgroundDraftActorUserId === undefined ||
    (input.lane === 'background' &&
      ORGANIZATION_ID.test(input.backgroundDraftActorUserId))
  )
}

function draftRateKeys(
  namespace: string,
  input: Parameters<AiAdmissionPort['acquire']>[0],
): string[] {
  if (input.backgroundDraftActorUserId === undefined) return []
  const base = `ai-admission:{${namespace}}:rate:draft`
  const organization = encodeOrganization(input.organizationId)
  const actor = encodeOrganization(input.backgroundDraftActorUserId)
  return [`${base}:actor:${actor}`, `${base}:organization:${organization}`]
}

type AdmissionKeys = Readonly<{
  rate: readonly [string, string, string]
  inFlight: readonly [string, string, string]
  lease: string
  actions: string
  globalRates: readonly [string, string]
}>

function encodeOrganization(organizationId: string): string {
  return Buffer.from(organizationId, 'utf8').toString('base64url')
}

function admissionKeys(
  namespace: string,
  lane: AiAdmissionLane,
  organizationId: string,
  propertyId: string,
  token: string,
): AdmissionKeys {
  // One hash tag keeps every key of an admission in the same cluster slot.
  const base = `ai-admission:{${namespace}}`
  const organization = encodeOrganization(organizationId)
  return {
    rate: [
      `${base}:rate:global:${lane}`,
      `${base}:rate:organization:${organization}:${lane}`,
      `${base}:rate:property:${propertyId}:${lane}`,
    ],
    inFlight: [
      `${base}:in-flight:global:${lane}`,
      `${base}:in-flight:organization:${organization}:${lane}`,
      `${base}:in-flight:property:${propertyId}:${lane}`,
    ],
    lease: `${base}:lease:${token}`,
    actions: `${base}:actions:property:${propertyId}:interactive`,
    globalRates: [`${base}:rate:global:interactive`, `${base}:rate:global:background`],
  }
}

type AcquireInput = Parameters<AiAdmissionPort['acquire']>[0]

const PROFILE_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/

/**
 * The server-supplied stage fields are well formed: a profile comes with its
 * deployment, an action key is opaque hex SHA-256 and the dispatch time is an
 * instant. Whether they are acceptable is the trial's decision.
 */
function validStageFields(input: AcquireInput): boolean {
  const profile = input.operationProfileVersion
  const deployment = input.providerDeploymentProfileVersion
  if ((profile === undefined) !== (deployment === undefined)) return false
  if (
    profile !== undefined &&
    (!PROFILE_NAME.test(profile) || !PROFILE_NAME.test(deployment ?? ''))
  ) {
    return false
  }
  const latest = input.latestDispatchEpochMillis
  return (
    (latest === undefined || (Number.isSafeInteger(latest) && latest >= 0)) &&
    isValidTrialActionKey(input.actionKey) &&
    (input.actionAlreadyAdmitted === undefined ||
      typeof input.actionAlreadyAdmitted === 'boolean')
  )
}

function validTrialPolicy(policy: AiAdmissionTrialPolicy | undefined): void {
  if (policy === undefined) return
  const problems = aiAdmissionTrialPolicyProblems(policy)
  if (problems.length > 0) {
    throw new Error(`AI admission trial policy is incoherent: ${problems.join('; ')}`)
  }
}

function minimumRateCap(lane: AiAdmissionLane): number {
  return Math.min(
    AI_ADMISSION_RATE_PER_MINUTE.global[lane],
    AI_ADMISSION_RATE_PER_MINUTE.organization[lane],
    AI_ADMISSION_RATE_PER_MINUTE.property[lane],
  )
}

function validLaneRequest(input: AcquireInput, headroom: number) {
  return (
    validDraftActor(input) &&
    isAiAdmissionLane(input.lane) &&
    UUID.test(input.propertyId) &&
    ORGANIZATION_ID.test(input.organizationId) &&
    Number.isSafeInteger(input.nowEpochMillis) &&
    input.nowEpochMillis >= 0 &&
    Number.isSafeInteger(headroom) &&
    headroom >= 0 &&
    headroom < minimumRateCap(input.lane) &&
    validStageFields(input)
  )
}

function trialClaim(
  result: Awaited<ReturnType<typeof acquireUnderTrial>>,
  input: AcquireInput,
  token: string,
  expiresAtEpochMillis: number,
): AiAdmissionClaim {
  if (result.kind === 'admitted') {
    return {
      ok: true,
      admissionId: token,
      expiresAtEpochMillis,
      ...(result.bindExecution ? { bindExecution: result.bindExecution } : {}),
      ...(input.latestDispatchEpochMillis === undefined
        ? {}
        : { latestDispatchEpochMillis: input.latestDispatchEpochMillis }),
    }
  }
  if (result.kind === 'busy' && isAiAdmissionScope(result.scope)) {
    return {
      ok: false,
      code: 'admission_busy',
      retryAfterEpochMillis: result.retryAt,
      scope: result.scope,
    }
  }
  return { ok: false, code: 'admission_unavailable' }
}

function legacyClaim(
  raw: unknown,
  input: AcquireInput,
  token: string,
  expiresAtEpochMillis: number,
): AiAdmissionClaim {
  if (!Array.isArray(raw) || raw.length !== 3) {
    return { ok: false, code: 'admission_unavailable' }
  }
  const instant = Number(raw[1])
  if (!Number.isSafeInteger(instant) || instant < input.nowEpochMillis) {
    return { ok: false, code: 'admission_unavailable' }
  }
  if (Number(raw[0]) !== 1) {
    const scope = raw[2]
    if (!isAiAdmissionScope(scope)) {
      return { ok: false, code: 'admission_unavailable' }
    }
    return {
      ok: false,
      code: 'admission_busy',
      retryAfterEpochMillis: instant,
      scope,
    }
  }
  return { ok: true, admissionId: token, expiresAtEpochMillis }
}

export type RedisAiLaneAdmissionOptions = Readonly<{
  /** Key namespace; tests use a unique one so shared Redis state cannot leak in. */
  namespace?: string
  /**
   * The reply stage trial. Absent (default),
   * admission is exactly today's and only today's legacy profiles are admitted.
   * Present, every replica must pass the same policy: see
   * `ai-lane-admission-trial.server.ts`. Nothing reads it from the environment.
   */
  trialPolicy?: AiAdmissionTrialPolicy
  /** Start the observation window once on application boot. */
  onObservationError?: () => void
  /** One server-owned selector controls both drafting and its extra headroom. */
  usesReviewedDrafts?: (scope: { organizationId: string; propertyId: string }) => boolean
}>

export const createRedisAiLaneAdmissionAdapter = (
  redis: Redis,
  idGen: () => string,
  options: RedisAiLaneAdmissionOptions = {},
): AiAdmissionPort => {
  const namespace = options.namespace ?? DEFAULT_NAMESPACE
  if (!NAMESPACE.test(namespace)) {
    throw new Error('AI admission namespace is invalid')
  }
  const trialPolicy = options.trialPolicy
  validTrialPolicy(trialPolicy)
  const accountKeys: AiTrialAccountKeys | null =
    trialPolicy === undefined
      ? null
      : trialAccountKeys(`ai-admission:{${namespace}}`, trialPolicy)
  if (accountKeys && trialPolicy && options.onObservationError) {
    void startTrialObservation(redis, accountKeys.epoch, trialPolicy).catch(
      options.onObservationError,
    )
  }

  return Object.freeze({
    async acquire(input) {
      const headroom = input.headroom ?? 0
      if (!validLaneRequest(input, headroom))
        return { ok: false, code: 'admission_unavailable' }
      if (
        trialPolicy === undefined &&
        input.operationProfileVersion !== undefined &&
        !isAiLegacyAdmissionProfile(input.operationProfileVersion)
      ) {
        // New stage work needs an explicit trial policy; there is none.
        return { ok: false, code: 'admission_unavailable' }
      }
      const id = idGen()
      if (!UUID.test(id)) return { ok: false, code: 'admission_unavailable' }
      const lane = input.lane
      const token = `a1.${lane}.${input.propertyId}.${encodeOrganization(input.organizationId)}.${id}`
      const keys = admissionKeys(
        namespace,
        lane,
        input.organizationId,
        input.propertyId,
        token,
      )
      const expiresAtEpochMillis = input.nowEpochMillis + AI_ADMISSION_LEASE_MILLIS
      const draftKeys = draftRateKeys(namespace, input)
      if (trialPolicy !== undefined && accountKeys !== null) {
        try {
          const result = await acquireUnderTrial(
            redis,
            trialPolicy,
            {
              ...input,
              headroom,
              reviewedProperty: options.usesReviewedDrafts?.(input) ?? true,
            },
            {
              lane: [...keys.rate, ...keys.inFlight],
              lease: keys.lease,
              actions: keys.actions,
              globalRates: keys.globalRates,
              account: accountKeys,
              draft: draftKeys,
            },
            token,
            expiresAtEpochMillis,
          )
          return trialClaim(result, input, token, expiresAtEpochMillis)
        } catch {
          return { ok: false, code: 'admission_unavailable' }
        }
      }
      try {
        const raw = await redis.eval(
          ACQUIRE_SCRIPT,
          8 + draftKeys.length,
          ...keys.rate,
          ...keys.inFlight,
          keys.lease,
          `ai-admission:{${namespace}}:trial:epoch`,
          ...draftKeys,
          input.nowEpochMillis,
          expiresAtEpochMillis,
          AI_ADMISSION_RATE_WINDOW_MILLIS,
          AI_ADMISSION_RATE_PER_MINUTE.global[lane],
          AI_ADMISSION_RATE_PER_MINUTE.organization[lane],
          AI_ADMISSION_RATE_PER_MINUTE.property[lane],
          AI_ADMISSION_IN_FLIGHT.global[lane],
          AI_ADMISSION_IN_FLIGHT.organization[lane],
          AI_ADMISSION_IN_FLIGHT.property[lane],
          token,
          headroom,
          AI_BACKGROUND_DRAFT_RATE_PER_MINUTE.actor,
          AI_BACKGROUND_DRAFT_RATE_PER_MINUTE.organization,
        )
        return legacyClaim(raw, input, token, expiresAtEpochMillis)
      } catch {
        return { ok: false, code: 'admission_unavailable' }
      }
    },

    async release(input) {
      const match = TOKEN.exec(input.admissionId)
      if (!match) return
      const [, lane, propertyId, encodedOrganization, id] = match
      if (!UUID.test(propertyId ?? '') || !UUID.test(id ?? '')) return
      const organizationId = Buffer.from(encodedOrganization ?? '', 'base64url').toString(
        'utf8',
      )
      if (!ORGANIZATION_ID.test(organizationId)) return
      const keys = admissionKeys(
        namespace,
        lane as AiAdmissionLane,
        organizationId,
        propertyId as string,
        input.admissionId,
      )
      try {
        const released = await redis.eval(
          RELEASE_SCRIPT,
          4,
          ...keys.inFlight,
          keys.lease,
          input.admissionId,
        )
        // Only the replica that closed the in-flight lease can settle the hold.
        if (released !== 1) return
      } catch {
        // Lease expiry remains the fail-closed release authority.
        return
      }
      if (accountKeys === null || input.dispatch === undefined) return
      try {
        await settleTrialDispatch(redis, accountKeys, input.admissionId, input.dispatch)
      } catch {
        // The weight keeps its full bound: the conservative outcome.
      }
    },
  })
}
