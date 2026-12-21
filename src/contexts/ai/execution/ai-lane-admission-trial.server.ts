import type { Redis } from 'ioredis'
import { consumePreparedCapacity } from '#/shared/ai-provider-control/prepared-invocation'
import { digestOf } from '#/shared/ai-operation/ai-digest'
import { preparedAiOperationTokenWeight } from './account-token-budget.server'
import type {
  AiAdmissionDispatchOutcome,
  BindAdmissionExecution,
} from './ai-lane-admission.port.server'
import {
  AI_ADMISSION_IN_FLIGHT,
  AI_LEGACY_REPLY_PROFILE_VERSION,
  AI_ON_DEMAND_ANALYSIS_INTERACTIVE_HEADROOM,
  AI_TRIAL_FIRST_DRAFT_CALLS,
  AI_ADMISSION_RATE_PER_MINUTE,
  AI_ADMISSION_RATE_WINDOW_MILLIS,
  AI_BACKGROUND_DRAFT_RATE_PER_MINUTE,
  aiAdmissionTrialWarmupMillis,
  type AiAdmissionLane,
  type AiAdmissionTrialOperation,
  type AiAdmissionTrialPolicy,
} from '../domain/admission-lanes'

// The reply stage trial's admission, used only when a trial policy is passed to
// the lane admission adapter explicitly. It is the legacy check plus, in the same
// Redis call: a property action limit beside the call limit, linked headroom
// for a classifier's first writer, and an account-wide rolling token weight.
//
// KEYS: 1-3 rate global/organization/property (this lane), 4-6 in-flight,
//   7 lease, 8 property interactive actions, 9-10 global rate interactive and
//   background, 11 trial epoch, 12 accounted admissions, 13 account holds,
//   14 account weights, 15 account total, 16-17 optional draft actor/organization.
// ARGV: 1 now, 2 lease expiry, 3 window, 4-6 rate caps (property cap is the
//   current one), 7-9 in-flight caps, 10 token, 11 headroom, 12-13 draft caps,
//   14 trial property call cap, 15 trial action cap, 16 action member ('' for none),
//   17 action already admitted (1/0), 18 linked headroom, 19 'new' or 'legacy',
//   20 weight, 21 linked writer weight, 22 usable tokens, 23 hold until,
//   24 policy version, 25 warm-up, 26 cleanup limit, 27 account key lifetime,
//   28 protected manager actions and concurrent slots (two calls per action).
//
// The trial epoch records the policy version and since when every sender has
// been counted. A missing epoch (a reset), another version (a mixed rollout),
// admissions in the global rate sets that no trial sender accounted for (an
// old replica), or account keys that disagree (a lost key) restart it. Until
// the warm-up has passed since then, new stage work is refused: unused capacity
// is never inferred from a missing key. Only new stages use the trial property
// caps. All interactive admissions share the same call and action counters.
// Expired weights are cleaned in bounded steps; any left over make the sum
// unverifiable. A denial changes no lane, action or weight.
//
// Returns {1, lease expiry, ''}, {0, retry at, scope} or {-1, 0, 'unavailable'}.
// All replicas observe the same clock. Use durations from the caller to move
// its permit to Redis time and translate a denial back to that caller's clock.
const SERVER_TIME = `
local clock = redis.call('TIME')
local now = tonumber(clock[1]) * 1000 + math.floor(tonumber(clock[2]) / 1000)
`
const EPOCH_TTL_MILLIS = 7 * 24 * 60 * 60 * 1000
const policyDigest = (policy: AiAdmissionTrialPolicy) =>
  digestOf('repkey-admission-trial-policy-v1\0', policy)

// Begin the full observation interval on an idle process boot. Never replace
// an epoch, clear a loss marker, claim a slot or move the start into the past.
// Unweighed admissions restart the interval. Admission always rechecks
// the mixed-replica and token ledgers before it trusts an elapsed interval.
export async function startTrialObservation(
  redis: Redis,
  epoch: string,
  policy: AiAdmissionTrialPolicy,
): Promise<void> {
  await redis.eval(
    `${SERVER_TIME}
    if redis.call('EXISTS', KEYS[1]) == 1 then return 0 end
    redis.call('HSET', KEYS[1], 'version', ARGV[1], 'since', now)
    return redis.call('PEXPIRE', KEYS[1], ARGV[2])
    `,
    1,
    epoch,
    policyDigest(policy),
    EPOCH_TTL_MILLIS,
  )
}

const TRIAL_ACQUIRE_SCRIPT = `${SERVER_TIME}
local callerNow = tonumber(ARGV[1])
local expires = now + (tonumber(ARGV[2]) - callerNow)
local window = tonumber(ARGV[3])
local token = ARGV[10]
local headroom = tonumber(ARGV[11])
local linked = tonumber(ARGV[18])
local isNew = ARGV[19] == 'new'
local weight = tonumber(ARGV[20])
local linkedWeight = tonumber(ARGV[21])
local usable = tonumber(ARGV[22])
local holdUntil = now + (tonumber(ARGV[23]) - callerNow)
local version = ARGV[24]
local warmup = tonumber(ARGV[25])
local cleanupLimit = tonumber(ARGV[26])
local accountTtl = tonumber(ARGV[27])
local managerFloor = tonumber(ARGV[28])
local after = '(' .. (now - window)

local function restart()
  redis.call('HSET', KEYS[11], 'version', version, 'since', now)
  return now
end

local blocked = redis.call('HGET', KEYS[11], 'blockedUntil')
if blocked and (not tonumber(blocked) or now < tonumber(blocked)) then
  return {-1, 0, 'unavailable'}
end
local previous = tonumber(redis.call('HGET', KEYS[11], 'held'))
local since = nil
if redis.call('HGET', KEYS[11], 'version') == version then
  since = tonumber(redis.call('HGET', KEYS[11], 'since'))
end
if since == nil then since = restart() end
redis.call('PEXPIRE', KEYS[11], ${EPOCH_TTL_MILLIS})

redis.call('ZREMRANGEBYSCORE', KEYS[12], '-inf', now - window)
local accounted = redis.call('ZCOUNT', KEYS[12], after, '+inf')
local sent = redis.call('ZCOUNT', KEYS[9], after, '+inf') + redis.call('ZCOUNT', KEYS[10], after, '+inf')
if sent > accounted then since = restart() end

local consistent = true
local total = redis.call('GET', KEYS[15])
local count = redis.call('ZCARD', KEYS[13])
if redis.call('HLEN', KEYS[14]) ~= count then consistent = false end
if total == false then
  total = 0
  local last = tonumber(redis.call('HGET', KEYS[11], 'lastExpiry'))
  if count > 0 or (previous and previous ~= 0 and (last == nil or last > now)) then consistent = false end
else
  total = tonumber(total)
  if total == nil or total < 0 or (total == 0 and count > 0) or (previous and previous ~= total) then
    consistent = false
    total = 0
  end
end
if consistent then
  local expired = redis.call('ZRANGEBYSCORE', KEYS[13], '-inf', now, 'LIMIT', 0, cleanupLimit)
  for _, member in ipairs(expired) do
    local held = tonumber(redis.call('HGET', KEYS[14], member))
    if held == nil or held <= 0 or held > total then consistent = false; break end
    total = total - held
    redis.call('HDEL', KEYS[14], member)
    redis.call('ZREM', KEYS[13], member)
  end
end
if consistent and (total < 0 or (total ~= 0 and redis.call('ZCARD', KEYS[13]) == 0)) then
  consistent = false
end
if consistent then
  redis.call('SET', KEYS[15], total, 'PX', accountTtl)
  redis.call('PEXPIRE', KEYS[13], accountTtl)
  redis.call('PEXPIRE', KEYS[14], accountTtl)
else
  -- Detected loss differs from first boot. Already authorized calls can
  -- still spend their bound, including those from an older policy.
  local last = tonumber(redis.call('HGET', KEYS[11], 'lastExpiry')) or 0
  redis.call('HSET', KEYS[11], 'blockedUntil', math.max(last, now + warmup))
  redis.call('DEL', KEYS[13], KEYS[14], KEYS[15])
  total = 0
  since = restart()
end
-- Keep a second total in the longer-lived epoch. Losing all three ledger
-- keys at once is not proof of a quiet minute.
redis.call('HSET', KEYS[11], 'held', total)
if not consistent or redis.call('ZCOUNT', KEYS[13], '-inf', now) > 0 then return {-1, 0, 'unavailable'} end
if redis.call('ZSCORE', KEYS[13], token) or redis.call('EXISTS', KEYS[7]) == 1 then return {-1, 0, 'unavailable'} end
local warm = now >= since + warmup
if isNew and not warm then return {-1, 0, 'unavailable'} end

local retryAt = 0
local denied = false
local refusedRank = 0
local scopes = {'property', 'organization', 'global'}
local function refuse(freeAt, rank)
  denied = true
  if freeAt > retryAt then retryAt = freeAt end
  if rank > refusedRank then refusedRank = rank end
end

local caps = {tonumber(ARGV[4]), tonumber(ARGV[5]), tonumber(ARGV[6])}
-- On-demand analysis uses legacy limits but shares both property counters
-- with staged drafts. Leave room against the tighter cap for each counter.
local actionCap = caps[3]
if isNew then
  caps[3] = tonumber(ARGV[14])
  actionCap = tonumber(ARGV[15])
elseif managerFloor > 0 then
  caps[3] = math.min(caps[3], tonumber(ARGV[14]))
  actionCap = math.min(actionCap, tonumber(ARGV[15]))
end
for i = 1, 3 do
  redis.call('ZREMRANGEBYSCORE', KEYS[i], '-inf', now - window)
  local protected = managerFloor * ${AI_TRIAL_FIRST_DRAFT_CALLS}
  -- After this property has used a writer in the current minute, keep one
  -- more writer slot for a correction or an in-progress draft. Reserving
  -- another full pair here can indefinitely starve its queued analysis.
  -- Global and organization reserves remain intact. Scan at most the cap.
  if i == 3 and managerFloor > 0 then
    for _, member in ipairs(redis.call('ZRANGE', KEYS[i], 0, caps[i] - 1)) do
      if string.sub(member, 1, 2) == 'w:' then protected = managerFloor; break end
    end
  end
  local allowed = caps[i] - math.max(headroom, protected) - linked
  local count = redis.call('ZCARD', KEYS[i])
  if allowed < 1 or count >= allowed then
    local freeAt = now + window
    if allowed >= 1 then
      local freeing = redis.call('ZRANGE', KEYS[i], count - allowed, count - allowed, 'WITHSCORES')
      if freeing[2] then freeAt = tonumber(freeing[2]) + window end
    end
    refuse(freeAt, 4 - i)
  end
end
for i = 4, 6 do
  redis.call('ZREMRANGEBYSCORE', KEYS[i], '-inf', now)
  local count = redis.call('ZCARD', KEYS[i])
  if count >= tonumber(ARGV[3 + i]) - managerFloor then
    local freeAt = now + 1000
    local earliest = redis.call('ZRANGE', KEYS[i], 0, 0, 'WITHSCORES')
    if earliest[2] then freeAt = math.min(tonumber(earliest[2]), now + 5000) end
    refuse(freeAt, 7 - i)
  end
end
for i = 16, #KEYS do
  redis.call('ZREMRANGEBYSCORE', KEYS[i], '-inf', now - window)
  local allowed = tonumber(ARGV[i - 4]) - linked
  local count = redis.call('ZCARD', KEYS[i])
  if allowed < 1 or count >= allowed then
    local freeAt = now + window
    if allowed >= 1 then
      local freeing = redis.call('ZRANGE', KEYS[i], count - allowed, count - allowed, 'WITHSCORES')
      if freeing[2] then freeAt = tonumber(freeing[2]) + window end
    end
    refuse(freeAt, 2)
  end
end

local actionMember = ARGV[16]
local newAction = false
if actionMember ~= '' then
  redis.call('ZREMRANGEBYSCORE', KEYS[8], '-inf', now - window)
  if ARGV[17] ~= '1' and redis.call('ZSCORE', KEYS[8], actionMember) == false then
    newAction = true
    local allowed = actionCap - math.max(headroom, managerFloor)
    local count = redis.call('ZCARD', KEYS[8])
    if allowed < 1 or count >= allowed then
      local freeAt = now + window
      if allowed >= 1 then
        local freeing = redis.call('ZRANGE', KEYS[8], count - allowed, count - allowed, 'WITHSCORES')
        if freeing[2] then freeAt = tonumber(freeing[2]) + window end
      end
      refuse(freeAt, 1)
    end
  end
end

if total + weight + linkedWeight > usable then
  local need = total + weight + linkedWeight - usable
  local freed = 0
  local freeAt = now + window
  local upcoming = redis.call('ZRANGEBYSCORE', KEYS[13], '(' .. now, '+inf', 'WITHSCORES', 'LIMIT', 0, cleanupLimit)
  for j = 1, #upcoming, 2 do
    freed = freed + (tonumber(redis.call('HGET', KEYS[14], upcoming[j])) or 0)
    freeAt = math.max(freeAt, tonumber(upcoming[j + 1]))
    if freed >= need then freeAt = tonumber(upcoming[j + 1]); break end
  end
  refuse(freeAt, 3)
end

if denied then return {0, callerNow + (retryAt - now), scopes[refusedRank]} end

for i = 1, 3 do
  -- Only the property rate member carries this tag. The global ledger
  -- and lease keep their original, unique admission token.
  local writer = i == 3 and isNew and linked == 0
  redis.call('ZADD', KEYS[i], now, writer and ('w:' .. token) or token)
  redis.call('PEXPIRE', KEYS[i], window * 2)
end
for i = 4, 6 do
  redis.call('ZADD', KEYS[i], expires, token)
  redis.call('PEXPIRE', KEYS[i], (expires - now) + window)
end
for i = 16, #KEYS do
  redis.call('ZADD', KEYS[i], now, token)
  redis.call('PEXPIRE', KEYS[i], window * 2)
end
redis.call('SET', KEYS[7], '1', 'PX', expires - now)
if newAction then
  redis.call('ZADD', KEYS[8], 'NX', now, actionMember)
  redis.call('PEXPIRE', KEYS[8], window * 2)
end
redis.call('ZADD', KEYS[12], now, token)
redis.call('PEXPIRE', KEYS[12], window * 2)
redis.call('ZADD', KEYS[13], holdUntil, token)
redis.call('HSET', KEYS[14], token, weight)
redis.call('INCRBY', KEYS[15], weight)
local last = tonumber(redis.call('HGET', KEYS[11], 'lastExpiry')) or 0
redis.call('HSET', KEYS[11], 'held', total + weight, 'lastExpiry', math.max(last, holdUntil))
redis.call('PEXPIRE', KEYS[13], accountTtl)
redis.call('PEXPIRE', KEYS[14], accountTtl)
redis.call('PEXPIRE', KEYS[15], accountTtl)
return {1, expires, ''}
`

/**
 * Shorten or end one admission's weight hold. Proof of no send removes it; a
 * confirmed send holds it until a minute after that send, never longer than it
 * already was. Anything else (an ambiguous outcome) keeps the full bound.
 * KEYS: holds, weights, total, epoch. ARGV: token, 'not_sent' or 'sent', sent at, window.
 */
const SETTLE_DISPATCH_SCRIPT = `${SERVER_TIME}
local held = tonumber(redis.call('HGET', KEYS[2], ARGV[1]))
if held == nil then return 0 end
if ARGV[2] == 'not_sent' then
  redis.call('ZREM', KEYS[1], ARGV[1])
  redis.call('HDEL', KEYS[2], ARGV[1])
  if redis.call('EXISTS', KEYS[3]) == 1 then redis.call('DECRBY', KEYS[3], held) end
  if redis.call('HEXISTS', KEYS[4], 'held') == 1 then redis.call('HINCRBY', KEYS[4], 'held', -held) end
  return 1
end
local current = tonumber(redis.call('ZSCORE', KEYS[1], ARGV[1]))
-- The confirmation arrives after dispatch. A slow replica cannot move the
-- start of the minute before that dispatch by reporting a stale timestamp.
local shorter = math.max(now,tonumber(ARGV[3])) + tonumber(ARGV[4])
if current ~= nil and shorter < current then
  redis.call('ZADD', KEYS[1], 'XX', shorter, ARGV[1])
end
return 1
`

// Reduce only the payload term, once and before authorization. All keys live
// in the admission hash slot. Claim identity and weight are independent of
// the request. No send is allowed on an expired, changed or incomplete hold.
// KEYS: epoch, holds, weights, total, lane lease.
// ARGV: original caller clock (test clock only), version, token, upper, bound, window, phase, staged observation interval.
const BIND_PREPARED_SCRIPT = `${SERVER_TIME}
local token = ARGV[3]
local upper = tonumber(ARGV[4])
local bound = tonumber(ARGV[5])
local expiry = tonumber(redis.call('ZSCORE', KEYS[2], token))
local total = tonumber(redis.call('GET', KEYS[4]))
if not expiry or expiry < now + tonumber(ARGV[6]) or
   not total or total < upper or bound <= 0 or bound > upper or
   redis.call('GET', KEYS[5]) ~= ARGV[7] or
   redis.call('HGET', KEYS[1], 'version') ~= ARGV[2] or
   not tonumber(redis.call('HGET', KEYS[1], 'since')) or
   (tonumber(ARGV[8]) > 0 and tonumber(redis.call('HGET', KEYS[1], 'since')) + tonumber(ARGV[8]) > now) or
   tonumber(redis.call('HGET', KEYS[1], 'held')) ~= total or
   redis.call('HLEN', KEYS[3]) ~= redis.call('ZCARD', KEYS[2]) or
   tonumber(redis.call('HGET', KEYS[3], token)) ~= upper then return 0 end
-- Validate without releasing weight. Only a separate confirmation can
-- commit the discount. The client cannot recall an in-flight commit.
if ARGV[7] == '1' then
  redis.call('SET', KEYS[5], 'checked', 'KEEPTTL')
  return 1
end
redis.call('SET', KEYS[5], 'bound', 'KEEPTTL')
redis.call('HSET', KEYS[3], token, bound)
redis.call('DECRBY', KEYS[4], upper - bound)
redis.call('HINCRBY', KEYS[1], 'held', bound - upper)
return 1
`

const ACTION_KEY = /^[0-9a-f]{64}$/

export type AiTrialAccountKeys = Readonly<{
  epoch: string
  accounted: string
  holds: string
  weights: string
  total: string
}>

export function trialAccountKeys(
  base: string,
  policy: AiAdmissionTrialPolicy,
): AiTrialAccountKeys {
  const account = `${base}:account:${policy.account.quotaKey}`
  return {
    epoch: `${base}:trial:epoch`,
    accounted: `${base}:trial:accounted`,
    holds: `${account}:holds`,
    weights: `${account}:weights`,
    total: `${account}:total`,
  }
}

export type AiTrialAcquireInput = Readonly<{
  organizationId: string
  propertyId: string
  lane: AiAdmissionLane
  reviewedProperty: boolean
  nowEpochMillis: number
  headroom: number
  operationProfileVersion?: string
  providerDeploymentProfileVersion?: string
  latestDispatchEpochMillis?: number
  actionKey?: string
  actionAlreadyAdmitted?: boolean
}>

export type AiTrialAcquireKeys = Readonly<{
  lane: readonly string[]
  lease: string
  actions: string
  globalRates: readonly [string, string]
  account: AiTrialAccountKeys
  draft: readonly string[]
}>

type TrialStage = Readonly<{
  kind: 'new' | 'legacy'
  weight: number
  linkedWeight: number
  linked: 0 | 1
  latestDispatch: number
}>

function findOperation(
  policy: AiAdmissionTrialPolicy,
  version: string | undefined,
): AiAdmissionTrialOperation | undefined {
  return policy.operations.find(
    (operation) => operation.operationProfileVersion === version,
  )
}

/**
 * The stage this admission is, from the policy alone: the weight, linked
 * writer and latest dispatch are server facts, never caller estimates. Null
 * means refuse: an operation the policy does not name or names under another
 * deployment, new stage work without its action identity or dispatch time, or
 * a dispatch time already passed or beyond the policy's allowance.
 */
function trialStageOf(
  policy: AiAdmissionTrialPolicy,
  input: AiTrialAcquireInput,
): TrialStage | null {
  const now = input.nowEpochMillis
  if (input.operationProfileVersion === undefined) {
    return {
      kind: 'legacy',
      weight: policy.unprofiledWeightTokens,
      linkedWeight: 0,
      linked: 0,
      latestDispatch: now + policy.untrackedDispatchAllowanceMillis,
    }
  }
  const operation = findOperation(policy, input.operationProfileVersion)
  if (
    operation === undefined ||
    operation.providerDeploymentProfileVersion !== input.providerDeploymentProfileVersion
  ) {
    return null
  }
  const latest = input.latestDispatchEpochMillis
  // Older paths may dispatch for their full lease. The shorter stage allowance
  // only applies to the new classifier and writer.
  const allowance =
    operation.role === 'legacy'
      ? policy.untrackedDispatchAllowanceMillis
      : policy.maxDispatchAllowanceMillis
  if (latest !== undefined && (latest < now || latest - now > allowance)) {
    return null
  }
  if (operation.role === 'legacy') {
    return {
      kind: 'legacy',
      weight: operation.weightTokens,
      linkedWeight: 0,
      linked: 0,
      latestDispatch: latest ?? now + policy.untrackedDispatchAllowanceMillis,
    }
  }
  if (!input.reviewedProperty || latest === undefined || input.actionKey === undefined)
    return null
  const writer = findOperation(policy, operation.firstWriterOperationProfileVersion)
  if (operation.role === 'classifier' && writer === undefined) return null
  return {
    kind: 'new',
    weight: operation.weightTokens,
    linkedWeight: operation.role === 'classifier' ? (writer?.weightTokens ?? 0) : 0,
    linked: operation.role === 'classifier' ? 1 : 0,
    latestDispatch: latest,
  }
}

export function isValidTrialActionKey(value: string | undefined): boolean {
  return value === undefined || ACTION_KEY.test(value)
}

/** How long account keys live without traffic: past every possible hold. */
function accountKeyLifetimeMillis(policy: AiAdmissionTrialPolicy): number {
  return aiAdmissionTrialWarmupMillis(policy) + AI_ADMISSION_RATE_WINDOW_MILLIS
}

export type AiTrialAcquireResult =
  | Readonly<{ kind: 'admitted'; bindExecution?: BindAdmissionExecution }>
  | Readonly<{ kind: 'busy'; retryAt: number; scope: unknown }>
  | Readonly<{ kind: 'unavailable' }>

function preparedBinding(
  redis: Redis,
  input: AiTrialAcquireInput,
  keys: AiTrialAcquireKeys,
  token: string,
  version: string,
  operation: AiAdmissionTrialOperation,
  warmup: number,
): BindAdmissionExecution {
  const { organizationId, propertyId, nowEpochMillis } = input
  const { weightTokens } = operation
  const { epoch, holds, weights, total } = keys.account
  const { lease } = keys
  let state: 'new' | 'attached' | 'used' = 'new'
  return (operationId, permitId) => {
    if (state !== 'new') return async () => false
    state = 'attached'
    return async (evidence) => {
      if (state !== 'attached') return false
      state = 'used'
      if (
        !consumePreparedCapacity(evidence) ||
        evidence.operationId !== operationId ||
        evidence.permitId !== permitId ||
        evidence.organizationId !== organizationId ||
        evidence.propertyId !== propertyId
      )
        return false
      const bound = preparedAiOperationTokenWeight(operation, evidence)
      if (bound === undefined) return false
      try {
        const adjust = (phase: 'validate' | 'commit') =>
          redis.eval(
            BIND_PREPARED_SCRIPT,
            5,
            epoch,
            holds,
            weights,
            total,
            lease,
            nowEpochMillis,
            version,
            token,
            weightTokens,
            bound,
            AI_ADMISSION_RATE_WINDOW_MILLIS,
            phase === 'validate' ? '1' : 'checked',
            operation.role === 'legacy' ? 0 : warmup,
          )
        if ((await adjust('validate')) !== 1 || evidence.signal.aborted) return false
        return (await adjust('commit')) === 1 && !evidence.signal.aborted
      } catch {
        return false
      }
    }
  }
}

export async function acquireUnderTrial(
  redis: Redis,
  policy: AiAdmissionTrialPolicy,
  input: AiTrialAcquireInput,
  keys: AiTrialAcquireKeys,
  token: string,
  expiresAtEpochMillis: number,
): Promise<AiTrialAcquireResult> {
  const stage = trialStageOf(policy, input)
  if (stage === null) return { kind: 'unavailable' }
  const lane = input.lane
  const interactive = lane === 'interactive'
  // Background drafts, analyses (even on demand) and unnamed callers share
  // the same ledger but must leave room for a manager to request a reply.
  const managerDraft =
    interactive &&
    (stage.kind === 'new' ||
      input.operationProfileVersion === AI_LEGACY_REPLY_PROFILE_VERSION)
  const reserve = managerDraft ? 0 : (policy.account.interactiveReserveTokens ?? 0)
  const actionMember = interactive ? (input.actionKey ?? token) : ''
  const version = policyDigest(policy)
  const raw = await redis.eval(
    TRIAL_ACQUIRE_SCRIPT,
    15 + keys.draft.length,
    ...keys.lane,
    keys.lease,
    keys.actions,
    ...keys.globalRates,
    keys.account.epoch,
    keys.account.accounted,
    keys.account.holds,
    keys.account.weights,
    keys.account.total,
    ...keys.draft,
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
    input.headroom,
    AI_BACKGROUND_DRAFT_RATE_PER_MINUTE.actor,
    AI_BACKGROUND_DRAFT_RATE_PER_MINUTE.organization,
    interactive
      ? policy.propertyInteractiveCallsPerMinute
      : AI_ADMISSION_RATE_PER_MINUTE.property[lane],
    policy.propertyInteractiveActionsPerMinute,
    actionMember,
    input.actionAlreadyAdmitted === true ? 1 : 0,
    stage.linked,
    stage.kind,
    stage.weight,
    stage.linkedWeight,
    policy.account.usableTokensPerMinute - reserve,
    stage.latestDispatch + AI_ADMISSION_RATE_WINDOW_MILLIS,
    version,
    aiAdmissionTrialWarmupMillis(policy),
    policy.cleanupLimit,
    accountKeyLifetimeMillis(policy),
    interactive && input.reviewedProperty && reserve > 0
      ? AI_ON_DEMAND_ANALYSIS_INTERACTIVE_HEADROOM
      : 0,
  )
  if (!Array.isArray(raw) || raw.length !== 3) return { kind: 'unavailable' }
  const code = Number(raw[0])
  if (code === 1) {
    const operation = findOperation(policy, input.operationProfileVersion)
    if (!operation || policy.account.interactiveReserveTokens === undefined)
      return { kind: 'admitted' }
    return {
      kind: 'admitted',
      bindExecution: preparedBinding(
        redis,
        input,
        keys,
        token,
        version,
        operation,
        aiAdmissionTrialWarmupMillis(policy),
      ),
    }
  }
  const retryAt = Number(raw[1])
  if (code !== 0 || !Number.isSafeInteger(retryAt) || retryAt < input.nowEpochMillis) {
    return { kind: 'unavailable' }
  }
  return { kind: 'busy', retryAt, scope: raw[2] }
}

export async function settleTrialDispatch(
  redis: Redis,
  keys: AiTrialAccountKeys,
  token: string,
  outcome: AiAdmissionDispatchOutcome,
): Promise<void> {
  if (outcome !== 'not_sent' && !Number.isSafeInteger(outcome.sentAtEpochMillis)) return
  await redis.eval(
    SETTLE_DISPATCH_SCRIPT,
    4,
    keys.holds,
    keys.weights,
    keys.total,
    keys.epoch,
    token,
    outcome === 'not_sent' ? 'not_sent' : 'sent',
    outcome === 'not_sent' ? 0 : outcome.sentAtEpochMillis,
    AI_ADMISSION_RATE_WINDOW_MILLIS,
  )
}
