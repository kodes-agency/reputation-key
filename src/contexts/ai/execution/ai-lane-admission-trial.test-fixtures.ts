import { createHash, randomUUID } from 'node:crypto'
import type { Redis } from 'ioredis'
import { organizationId, propertyId } from '#/shared/domain/ids'
import {
  aiAdmissionTrialWarmupMillis,
  type AiAdmissionTrialPolicy,
} from '../domain/admission-lanes'
import { createRedisAiLaneAdmissionAdapter } from './ai-lane-admission.adapter.server'
import type { AiAdmissionClaim, AiAdmissionPort } from './ai-lane-admission.port.server'

export const TRIAL_NOW = Date.parse('2026-12-16T12:00:00.000Z')
export const SCENARIO = 'reply-scenario-v1'
export const WRITER = 'reply-suggestion-v3'
export const DEPLOYMENT = 'private-beta-global-v2'
export const ANALYSIS = 'review-analysis-v3'
export const LEGACY_DRAFT = 'reply-suggestion-v2'
export const LEGACY_DRAFT_DEPLOYMENT = 'private-beta-global-v3'

/** A small, readable trial policy: classifier 12 units, writer 20, analysis 10. */
export function trialPolicy(
  overrides: Partial<AiAdmissionTrialPolicy> & { usable?: number } = {},
): AiAdmissionTrialPolicy {
  const { usable, ...rest } = overrides
  return Object.freeze({
    policyVersion: 'reply-stage-trial-v1',
    propertyInteractiveCallsPerMinute: 12,
    propertyInteractiveActionsPerMinute: 6,
    account: Object.freeze({
      quotaKey: 'openai-main',
      usableTokensPerMinute: usable ?? 100,
      reservedOutsideTokensPerMinute: 0,
    }),
    operations: Object.freeze([
      Object.freeze({
        operationProfileVersion: SCENARIO,
        providerDeploymentProfileVersion: DEPLOYMENT,
        role: 'classifier' as const,
        weightTokens: 12,
        firstWriterOperationProfileVersion: WRITER,
      }),
      Object.freeze({
        operationProfileVersion: WRITER,
        providerDeploymentProfileVersion: DEPLOYMENT,
        role: 'writer' as const,
        weightTokens: 20,
      }),
      Object.freeze({
        operationProfileVersion: ANALYSIS,
        providerDeploymentProfileVersion: DEPLOYMENT,
        role: 'legacy' as const,
        weightTokens: 10,
      }),
      Object.freeze({
        operationProfileVersion: LEGACY_DRAFT,
        providerDeploymentProfileVersion: LEGACY_DRAFT_DEPLOYMENT,
        role: 'legacy' as const,
        weightTokens: 8,
      }),
    ]),
    unprofiledWeightTokens: 10,
    untrackedDispatchAllowanceMillis: 150_000,
    maxDispatchAllowanceMillis: 70_000,
    cleanupLimit: 64,
    ...rest,
  })
}

/** Opaque server action identity, as the trusted route derives it. */
export const actionKeyOf = (label: string): string =>
  createHash('sha256').update(`test-action:${label}`).digest('hex')

export type TrialHarness = ReturnType<typeof trialHarness>

/** Virtualise only Redis TIME to replay exact minute boundaries quickly.
 * The skew test bypasses this wrapper and uses the real server clock. */
function virtualServerClock(redis: Redis): Redis {
  const withClock = `
    local original = redis
    local ms = tonumber(ARGV[#ARGV])
    ARGV[#ARGV] = nil
    local redis = {call=function(command,...)
      if command == 'TIME' then return {math.floor(ms / 1000), (ms % 1000) * 1000} end
      return original.call(command,...)
    end}
  `
  return {
    eval(script: string, keyCount: number, ...values: Array<string | number>) {
      // Acquire starts at the fixture time. For a confirmed dispatch the
      // simulation delivers its acknowledgement at the instant of the send.
      const now = keyCount === 4 ? (values[keyCount + 2] ?? TRIAL_NOW) : values[keyCount]!
      return redis.eval(withClock + script, keyCount, ...values, now)
    },
  } as unknown as Redis
}

/**
 * One namespace on the isolated test Redis, with a fresh organization and
 * property per test and helpers that name each stage the way the trusted route
 * will.
 */
export function trialHarness(redis: Redis, policy: AiAdmissionTrialPolicy) {
  const namespace = `test-${randomUUID().slice(0, 8)}`
  const base = `ai-admission:{${namespace}}`
  const adapter = (
    options: {
      policy?: AiAdmissionTrialPolicy | null
      realClock?: boolean
      usesReviewedDrafts?: (scope: {
        organizationId: string
        propertyId: string
      }) => boolean
    } = {},
  ) =>
    createRedisAiLaneAdmissionAdapter(
      options.realClock ? redis : virtualServerClock(redis),
      randomUUID,
      {
        namespace,
        ...(options.usesReviewedDrafts
          ? { usesReviewedDrafts: options.usesReviewedDrafts }
          : {}),
        ...(options.policy === null ? {} : { trialPolicy: options.policy ?? policy }),
      },
    )
  const state = {
    organization: organizationId(`org-${randomUUID()}`),
    property: propertyId(randomUUID()),
  }
  const account = `${base}:account:${policy.account.quotaKey}`
  const keys = {
    epoch: `${base}:trial:epoch`,
    holds: `${account}:holds`,
    weights: `${account}:weights`,
    total: `${account}:total`,
    actions: (property = state.property) =>
      `${base}:actions:property:${property}:interactive`,
    propertyRate: (property = state.property) =>
      `${base}:rate:property:${property}:interactive`,
    globalRate: (lane: 'interactive' | 'background') => `${base}:rate:global:${lane}`,
  }

  type Stage = Readonly<{
    at: number
    action?: string
    already?: boolean
    property?: typeof state.property
    lane?: 'interactive' | 'background'
    headroom?: number
    latest?: number
    admission?: AiAdmissionPort
  }>

  const stage = (operation: string, deployment: string, input: Stage) =>
    (input.admission ?? adapter()).acquire({
      organizationId: state.organization,
      propertyId: input.property ?? state.property,
      lane: input.lane ?? 'interactive',
      nowEpochMillis: input.at,
      operationProfileVersion: operation,
      providerDeploymentProfileVersion: deployment,
      latestDispatchEpochMillis: input.latest ?? input.at + 30_000,
      ...(input.headroom === undefined ? {} : { headroom: input.headroom }),
      ...(input.action === undefined ? {} : { actionKey: actionKeyOf(input.action) }),
      ...(input.already === undefined ? {} : { actionAlreadyAdmitted: input.already }),
    })

  /** Free the in-flight slot only: the weight keeps its full bound. */
  const settle = async (admission: AiAdmissionPort, claim: AiAdmissionClaim) => {
    if (claim.ok) await admission.release({ admissionId: claim.admissionId })
    return claim
  }

  return {
    namespace,
    base,
    keys,
    state,
    adapter,
    classifier: (input: Stage) => stage(SCENARIO, DEPLOYMENT, input),
    writer: (input: Stage) => stage(WRITER, DEPLOYMENT, input),
    analysis: (input: Stage) =>
      stage(ANALYSIS, DEPLOYMENT, { lane: 'background', ...input }),
    settle,
    /** Start the trial epoch long enough ago for this policy to rely on its counts. */
    async warm(admission: AiAdmissionPort = adapter(), now = TRIAL_NOW) {
      const at = now - aiAdmissionTrialWarmupMillis(policy) - 1
      await settle(
        admission,
        await admission.acquire({
          organizationId: organizationId(`org-${randomUUID()}`),
          propertyId: propertyId(randomUUID()),
          lane: 'background',
          nowEpochMillis: at,
        }),
      )
    },
    async total() {
      return Number((await redis.get(keys.total)) ?? 'NaN')
    },
    async snapshot() {
      const all = (await redis.keys(`${base}:*`)).sort()
      const entries = await Promise.all(
        all
          .filter((key) => !key.endsWith(':trial:epoch'))
          .map(async (key) => {
            const type = await redis.type(key)
            if (type === 'zset')
              return [key, await redis.zrange(key, 0, -1, 'WITHSCORES')]
            if (type === 'hash') return [key, await redis.hgetall(key)]
            return [key, await redis.get(key)]
          }),
      )
      return Object.fromEntries(entries)
    },
    async clear() {
      const all = await redis.keys(`${base}:*`)
      if (all.length > 0) await redis.del(...all)
      state.organization = organizationId(`org-${randomUUID()}`)
      state.property = propertyId(randomUUID())
    },
  }
}
