export type GoogleEndpointClass =
  | 'account-management'
  | 'business-information'
  | 'performance'
  | 'oauth-token'
  | 'oauth-jwks'
  | 'oauth-revoke'
  | 'reviews'
  | 'notifications'

export const GOOGLE_PROVIDER_ROUTE_CATALOGUE_VERSION = '2026-12-01' as const

export const GOOGLE_PERFORMANCE_CATALOG_VERSION = '2026-12-01' as const
const GOOGLE_PERFORMANCE_DAILY_METRIC_MEMBERSHIP = Object.freeze({
  BUSINESS_IMPRESSIONS_DESKTOP_MAPS: true,
  BUSINESS_IMPRESSIONS_DESKTOP_SEARCH: true,
  BUSINESS_IMPRESSIONS_MOBILE_MAPS: true,
  BUSINESS_IMPRESSIONS_MOBILE_SEARCH: true,
  MESSAGING_CLICKS: true,
  BUSINESS_DIRECTION_REQUESTS: true,
  CALL_CLICKS: true,
  WEBSITE_CLICKS: true,
  BUSINESS_BOOKINGS: true,
  BUSINESS_FOOD_MENU_CLICKS: true,
} as const satisfies Readonly<Record<string, true>>)
const GOOGLE_PERFORMANCE_DAILY_METRIC_LOOKUP: Readonly<Record<string, true>> =
  GOOGLE_PERFORMANCE_DAILY_METRIC_MEMBERSHIP
export type GooglePerformanceDailyMetric =
  keyof typeof GOOGLE_PERFORMANCE_DAILY_METRIC_MEMBERSHIP
export const GOOGLE_PERFORMANCE_DAILY_METRICS = Object.freeze(
  Object.keys(
    GOOGLE_PERFORMANCE_DAILY_METRIC_MEMBERSHIP,
  ) as GooglePerformanceDailyMetric[],
)
export function isGooglePerformanceDailyMetric(
  value: string,
): value is GooglePerformanceDailyMetric {
  return GOOGLE_PERFORMANCE_DAILY_METRIC_LOOKUP[value] === true
}
export const MAX_GOOGLE_PERFORMANCE_DAILY_VALUE = 6_152_458_507_336 as const
export const MAX_GOOGLE_PERFORMANCE_RESPONSE_BYTES = 5 * 1024 * 1024
export const GOOGLE_PROVIDER_ROUTE_KEYS = [
  'account-management.accounts.list',
  'business-information.locations.list',
  'performance.fetch',
  'performance.keywords',
  'oauth.token.exchange',
  'oauth.token.refresh',
  'oauth.jwks',
  'oauth.revoke',
  'notifications.get',
  'notifications.subscribe',
  'notifications.unsubscribe',
  'reviews.list',
  'reviews.get',
  'reviews.reply',
] as const
export type GoogleProviderRouteKey = (typeof GOOGLE_PROVIDER_ROUTE_KEYS)[number]

export type GoogleRequestClass =
  | 'identity'
  | 'discovery'
  | 'performance'
  | 'credential_refresh'
  | 'credential_cleanup'
  | 'reviews'
  | 'notifications'

export type GoogleQuotaKey = Readonly<{
  credentialFingerprint: string
  projectFingerprint: string
  endpointClass: GoogleEndpointClass
  organizationId: string
  initiatorUserId: string | null
  connectionId: string | null
  propertyId: string | null
}>

export type GoogleQuotaResult =
  | Readonly<{ ok: true; remaining: number }>
  | Readonly<{
      ok: false
      code:
        | 'quota_exhausted'
        | 'deadline_exceeded'
        | 'invalid_request'
        | 'coordination_unavailable'
        | 'key_collision'
      retryAfterMs: number
      /**
       * Which of the policy's buckets refused (the one that would take longest
       * to refill), by its policy id: `project-minute` or
       * `credential-project-endpoint-minute`. Set when a bucket refused, on
       * `quota_exhausted` and on a `deadline_exceeded` that was a refusal too late.
       */
      refusedBucket?: string
    }>

export type GoogleQuotaCoordinator = Readonly<{
  acquire: (
    key: GoogleQuotaKey,
    cost: number,
    deadlineMs: number,
  ) => Promise<GoogleQuotaResult>
}>

export type GoogleInFlightKey = GoogleQuotaKey &
  Readonly<{ requestClass: GoogleRequestClass }>

export type GoogleInFlightLease = Readonly<{
  leaseId: string
  expiresAtMs: number
}>

export type GoogleInFlightResult =
  | Readonly<{ ok: true; lease: GoogleInFlightLease }>
  | Readonly<{
      ok: false
      code:
        | 'limit_exhausted'
        | 'deadline_exceeded'
        | 'invalid_request'
        | 'coordination_unavailable'
        | 'key_collision'
      retryAfterMs: number
    }>

export type GoogleInFlightCoordinator = Readonly<{
  acquire: (key: GoogleInFlightKey, deadlineMs: number) => Promise<GoogleInFlightResult>
  release: (key: GoogleInFlightKey, lease: GoogleInFlightLease) => Promise<boolean>
}>
