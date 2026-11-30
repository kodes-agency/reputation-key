import type { LoggerPort } from '#/shared/domain/logger.port'
import { getExecutionPolicy } from '#/shared/auth/execution-policy'
import type { ProviderAuthorizationLeaseService } from '#/shared/provider-ephemeral/authorization-lease'
import type { VersionedHmacKeyring } from '#/shared/security/versioned-hmac-keyring'
import type { GooglePerformanceDependencyDescriptor } from '#/shared/architecture/google-performance-live-boundary'
import type { PropertyGoogleBindingPublicApi } from '#/contexts/property/public-api'
import type {
  ActiveConnectionTokenProvider,
  ActiveConnectionTokenProviderDeps,
} from '../connections/active-connection-token-provider.server'
import { sameAuthorizationVectorExceptCredentialGeneration } from '../provider/google-authorization-vector.server'
import {
  createGooglePerformanceAuthorizer,
  type PerformanceContentAuthorizer,
} from './google-performance-authorizer.server'
import { createGetPropertyGooglePerformance } from './get-property-google-performance.server'
import { createRenewGooglePerformanceLease } from './renew-google-performance-lease.server'
import { createGooglePerformanceHistoryProbe } from './google-performance-probe.server'
import { createGooglePerformanceAdapter } from './google-performance.adapter.server'
import { createGetPropertyGoogleSearchWords } from './get-property-google-search-words.server'
import { createGoogleSearchWordsAdapter } from './google-search-words.adapter.server'
import type { ActiveMemberAuthResolver } from '../provider/active-member-auth.adapter.server'
import type {
  GoogleAuthorizedProviderExecutor,
  GoogleProviderTokenAccess,
} from '../provider/google-client.port.server'
import { createSingle401RefreshExecutor } from '../provider/google-client.server'

/**
 * ADR 0050 §10: the live Google Performance path may not depend on a write
 * repository, a queue/job, a server cache, or Metric. This array is the machine-
 * readable statement of what the real wiring below actually injects into
 * `createGetPropertyGooglePerformance` (see the block that assigns
 * `getPropertyGooglePerformance`) — one entry per injected dependency, naming
 * the property it is injected as and the module specifier it comes from.
 *
 * `src/shared/architecture/google-performance-live-boundary.test.ts` asserts
 * `validateGooglePerformanceLiveDependencies` over this array AND parses the
 * real call site to require the injected property names to match `injectedAs`
 * exactly, so a new injected dependency cannot be added without appearing here
 * (and therefore without facing the validator). The same test walks the use
 * case's transitive runtime module graph against the forbidden module paths, so
 * a forbidden dependency reached indirectly also fails.
 */
export type GooglePerformanceWiringDescriptor = GooglePerformanceDependencyDescriptor &
  Readonly<{ injectedAs: string }>

export const GOOGLE_PERFORMANCE_LIVE_DEPENDENCY_DESCRIPTORS: readonly GooglePerformanceWiringDescriptor[] =
  Object.freeze([
    // Interactive authorization seam (ExecutionPolicy + Google Content authority
    // + property binding read); no durable Performance write.
    Object.freeze({
      injectedAs: 'authorize',
      kind: 'execution_policy',
      modulePath:
        '#/contexts/integration/performance/google-performance-authorizer.server',
    }),
    // Request-lifetime provider read adapter. It is an adapter
    // (google-performance.adapter.server.ts), not a repository/job/queue/cache
    // module.
    Object.freeze({
      injectedAs: 'fetchReport',
      kind: 'google_performance_source',
      modulePath: '#/contexts/integration/performance/google-performance.adapter.server',
    }),
    Object.freeze({
      injectedAs: 'issueLease',
      kind: 'provider_content_lease',
      modulePath: '#/shared/provider-ephemeral/authorization-lease',
    }),
    Object.freeze({
      injectedAs: 'clock',
      kind: 'clock',
      modulePath: '#/shared/domain/clock',
    }),
  ])

/**
 * The same statement for the search words read, which is a second use case
 * beside the daily figures: `createGetPropertyGoogleSearchWords` below injects
 * exactly these properties, and the live-boundary test parses that call.
 */
export const GOOGLE_SEARCH_WORDS_LIVE_DEPENDENCY_DESCRIPTORS: readonly GooglePerformanceWiringDescriptor[] =
  Object.freeze([
    Object.freeze({
      injectedAs: 'authorize',
      kind: 'execution_policy',
      modulePath:
        '#/contexts/integration/performance/google-performance-authorizer.server',
    }),
    Object.freeze({
      injectedAs: 'fetchKeywords',
      kind: 'google_performance_source',
      modulePath: '#/contexts/integration/performance/google-search-words.adapter.server',
    }),
    Object.freeze({
      injectedAs: 'issueLease',
      kind: 'provider_content_lease',
      modulePath: '#/shared/provider-ephemeral/authorization-lease',
    }),
    Object.freeze({
      injectedAs: 'clock',
      kind: 'clock',
      modulePath: '#/shared/domain/clock',
    }),
  ])

export type GooglePerformanceRuntimeDeps = Readonly<{
  clock: () => Date
  logger: LoggerPort
  connectionRepo: ActiveConnectionTokenProviderDeps['connectionRepo']
  tokenProvider: ActiveConnectionTokenProvider
  providerTokenAccess: GoogleProviderTokenAccess
  resolveActiveMember: ActiveMemberAuthResolver
  propertyBindingApi: PropertyGoogleBindingPublicApi
  executor: GoogleAuthorizedProviderExecutor | undefined
  authorizeContent: PerformanceContentAuthorizer | undefined
  principalKeys: VersionedHmacKeyring | undefined
  leases: ProviderAuthorizationLeaseService | undefined
}>

export type GooglePerformanceRuntime = Readonly<{
  getPropertyGooglePerformance: ReturnType<
    typeof createGetPropertyGooglePerformance
  > | null
  /** Search words share the Performance authorizer, lease and renewal. */
  getPropertyGoogleSearchWords: ReturnType<
    typeof createGetPropertyGoogleSearchWords
  > | null
  renewGooglePerformanceLease: ReturnType<typeof createRenewGooglePerformanceLease> | null
  /** TEMPORARY history probe; deleted with the Performance redesign (W1). */
  probeGooglePerformanceHistory: ReturnType<
    typeof createGooglePerformanceHistoryProbe
  > | null
}>

const UNAVAILABLE: GooglePerformanceRuntime = Object.freeze({
  getPropertyGooglePerformance: null,
  getPropertyGoogleSearchWords: null,
  renewGooglePerformanceLease: null,
  probeGooglePerformanceHistory: null,
})

/**
 * Live Google Performance: authorization, a provider read and a renewable lease.
 * Nothing here is stored; absent any provider dependency the feature is off.
 */
export const createGooglePerformanceRuntime = (
  deps: GooglePerformanceRuntimeDeps,
): GooglePerformanceRuntime => {
  const {
    propertyBindingApi,
    executor,
    authorizeContent,
    principalKeys,
    leases,
    resolveActiveMember,
  } = deps
  if (!executor || !authorizeContent || !principalKeys || !leases) {
    return UNAVAILABLE
  }
  const { tokenProvider } = deps
  const authorize = createGooglePerformanceAuthorizer({
    resolveActor: resolveActiveMember,
    readBinding: propertyBindingApi.readInternal,
    findConnection: deps.connectionRepo.findById,
    getAccessToken: tokenProvider.getAccessToken,
    decide: (request) => getExecutionPolicy().decide(request),
    authorizeGoogleContent: authorizeContent,
    principalKeys,
    clock: deps.clock,
    logger: deps.logger,
  })
  const providerExecutor = createSingle401RefreshExecutor({
    executor,
    ...deps.providerTokenAccess,
    reauthorize: async ({ authorization }) => {
      if (
        authorization.capability !== 'property.read_gbp_performance' ||
        authorization.propertyId === null ||
        authorization.initiatorUserId === null
      ) {
        throw new Error('Google Performance reauthorization is unavailable')
      }
      const actor = await resolveActiveMember(
        authorization.organizationId,
        authorization.initiatorUserId,
      )
      if (!actor) {
        throw new Error('Google Performance reauthorization is unavailable')
      }
      const refreshed = await authorize({
        actor,
        propertyId: authorization.propertyId,
        phase: 'before_provider',
        requireAccessToken: false,
      })
      if (!refreshed.ok) {
        throw new Error('Google Performance reauthorization is unavailable')
      }
      if (
        !sameAuthorizationVectorExceptCredentialGeneration(
          refreshed.snapshot.authorizationVector,
          authorization.authorizationVector,
        )
      ) {
        throw new Error('Google Performance reauthorization changed')
      }
      return {
        capability: 'property.read_gbp_performance',
        organizationId: refreshed.snapshot.organizationId,
        propertyId: refreshed.snapshot.propertyId,
        connectionId: refreshed.snapshot.connectionId,
        initiatorUserId: actor.userId,
        expectedCredentialGeneration: refreshed.snapshot.credentialGeneration,
        authorizationVector: refreshed.snapshot.authorizationVector,
      }
    },
  })
  const source = createGooglePerformanceAdapter({
    executor: providerExecutor,
    nowMs: () => deps.clock().getTime(),
  })
  const fetchReport: Parameters<
    typeof createGetPropertyGooglePerformance
  >[0]['fetchReport'] = (input, actor, snapshot, accessToken) =>
    source.fetchReport(input, accessToken, {
      capability: 'property.read_gbp_performance',
      organizationId: snapshot.organizationId,
      propertyId: snapshot.propertyId,
      connectionId: snapshot.connectionId,
      initiatorUserId: actor.userId,
      expectedCredentialGeneration: snapshot.credentialGeneration,
      authorizationVector: snapshot.authorizationVector,
    })
  const searchWordsSource = createGoogleSearchWordsAdapter({
    executor: providerExecutor,
    nowMs: () => deps.clock().getTime(),
  })
  const fetchKeywords: Parameters<
    typeof createGetPropertyGoogleSearchWords
  >[0]['fetchKeywords'] = (input, actor, snapshot, accessToken) =>
    searchWordsSource.fetchKeywords(input, accessToken, {
      capability: 'property.read_gbp_performance',
      organizationId: snapshot.organizationId,
      propertyId: snapshot.propertyId,
      connectionId: snapshot.connectionId,
      initiatorUserId: actor.userId,
      expectedCredentialGeneration: snapshot.credentialGeneration,
      authorizationVector: snapshot.authorizationVector,
    })
  const issueLease: Parameters<
    typeof createGetPropertyGooglePerformance
  >[0]['issueLease'] = ({ actor, snapshot, absoluteDeadlineMs, nowMs }) =>
    leases.issue({
      audience: 'performance',
      capability: 'property.read_gbp_performance',
      organizationId: snapshot.organizationId,
      initiatorUserId: actor.userId,
      propertyId: snapshot.propertyId,
      connectionId: snapshot.connectionId,
      principalHmacKeyVersion: snapshot.principalHmacKeyVersion,
      principalHmac: snapshot.principalHmac,
      authorizationFenceSha256: snapshot.authorizationFenceSha256,
      absoluteDeadlineMs,
      nowMs,
    })
  // ADR 0050 §10 live boundary. Every property injected here MUST have a
  // matching entry in GOOGLE_PERFORMANCE_LIVE_DEPENDENCY_DESCRIPTORS above;
  // the architecture test parses this call and fails on any drift.
  const getPropertyGooglePerformance = createGetPropertyGooglePerformance({
    authorize,
    fetchReport,
    issueLease,
    clock: deps.clock,
  })
  // ADR 0050 §10 live boundary for search words: see
  // GOOGLE_SEARCH_WORDS_LIVE_DEPENDENCY_DESCRIPTORS above.
  const getPropertyGoogleSearchWords = createGetPropertyGoogleSearchWords({
    authorize,
    fetchKeywords,
    issueLease,
    clock: deps.clock,
  })
  const renewGooglePerformanceLease = createRenewGooglePerformanceLease({
    authorize,
    renew: leases.renew,
    clock: deps.clock,
    logger: deps.logger,
  })
  // TEMPORARY: same authorizer, adapter and clock as the live read; no lease,
  // because the probe returns counts only and nothing to renew.
  const probeGooglePerformanceHistory = createGooglePerformanceHistoryProbe({
    authorize,
    fetchReport,
    clock: deps.clock,
  })
  return Object.freeze({
    getPropertyGooglePerformance,
    getPropertyGoogleSearchWords,
    renewGooglePerformanceLease,
    probeGooglePerformanceHistory,
  })
}
