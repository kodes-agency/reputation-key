import { shouldCountGuestVisit } from './count-guest-visit'
// Guest context — scan & public portal read server functions (split from public.ts)

import { createServerFn } from '@tanstack/react-start'
import { setResponseHeader } from '@tanstack/react-start/server'
import {
  decidePublicExecution,
  type ExecutionDecision,
} from '#/shared/auth/execution-policy'
import type { GuestResponseFormAvailability } from '../page/public-portal.contracts'
import { tracedHandler } from '#/shared/observability/traced-server-fn'
import { enrichSpan } from '#/shared/observability/request-context'
import { z } from 'zod/v4'
import { guestLocaleSchema } from '#/shared/domain-schemas/guest-locale-schemas'
import { match } from 'ts-pattern'
import { HTTP_STATUS } from '#/shared/http/status'
import { getContainer } from '#/composition'
import { headersFromContext } from '#/shared/auth/headers'
import { throwContextError, catchUntagged } from '#/shared/auth/server-errors'
import { isGuestError } from '../domain/errors'
import type { GuestErrorCode } from '../domain/errors'
import {
  organizationId,
  portalAccessArtifactId,
  portalId,
  portalLinkId,
  propertyId,
} from '#/shared/domain/ids'
import { clientIpFromHeaders } from '#/shared/security/client-ip'
import {
  applyGuestPublicResponsePrivacy,
  guestPublicResponseValidator,
} from './public-response-privacy.server'
import { checkLayeredGuestRateLimit, guestRateLimitKeys } from './guest-session'
import { QUALIFIED_SCAN_BUDGET } from './guest-rate-limit-budgets'
import { toPublicPortalLoaderData } from '../page/public-portal.contracts'

// ── Error → HTTP status mapping (exhaustive) ──────────────────────

export const guestErrorStatus = (code: GuestErrorCode): number =>
  match(code)
    .with('rate_limit_exceeded', () => 429)
    .with(
      'invalid_rating',
      'duplicate_rating',
      'duplicate_feedback',
      'feedback_too_long',
      'feedback_empty',
      'invalid_source',
      'invalid_session',
      () => 400,
    )
    .with('portal_not_found', () => HTTP_STATUS.NOT_FOUND)
    .with('portal_inactive', () => 410)
    .with('forbidden', () => HTTP_STATUS.FORBIDDEN)
    .exhaustive()

// ── Helpers ───────────────────────────────────────────────────────

/**
 * The one answer to a failed Guest use case: a tagged refusal with the status its
 * code maps to, anything else as a sanitised 500.
 */
function throwGuestFailure(e: unknown): never {
  if (isGuestError(e)) throwContextError('GuestError', e, guestErrorStatus(e.code))
  throw catchUntagged(e)
}

// ── recordScan ────────────────────────────────────────────────────

const recordScanSchema = z.object({
  token: z.string().min(1).max(256),
  csrfNonce: z.uuid(),
  accessArtifactId: z.uuid().nullable(),
})

export const recordScanFn = createServerFn({ method: 'POST' })
  .validator(guestPublicResponseValidator(recordScanSchema))
  .handler(
    tracedHandler(
      async ({ data }) => {
        applyGuestPublicResponsePrivacy()
        const container = getContainer()
        const useCases = container.guestPublicApi.requests
        const { rateLimiter, clock } = container
        const headers = await headersFromContext()
        // A Portal that is not there (unknown token, closed Portal, replaced code) is
        // the tagged `portal_not_found`: a 404 with the body a session that does not
        // fit gets below, not an untagged 500. The lookup comes before every limiter
        // because the limiter keys are derived from the Portal it resolves.
        const portal = await useCases
          .getPublicPortal({ token: data.token })
          .catch(throwGuestFailure)
        const scope = {
          organizationId: organizationId(portal.organizationId),
          propertyId: propertyId(portal.propertyId),
          portalId: portalId(portal.portal.id),
        }
        const session = useCases.guestSessions.verify(headers?.get('cookie') ?? '', scope)
        if (!session || !useCases.guestSessions.verifyCsrf(session, data.csrfNonce)) {
          throwContextError(
            'GuestError',
            { code: 'portal_not_found', message: 'Portal not found' },
            404,
          )
        }
        const observedAt = clock()
        const decision = await decidePublicExecution({
          action: 'public:portal.analytics.record',
          capability: 'portal.public_read',
          ...scope,
          now: observedAt,
        })
        if (!decision.allowed) {
          return {
            success: false,
            retryable: decision.reason === 'policy_unavailable',
          }
        }
        const pseudonym = useCases.guestPublicRuntime.hashNetworkPseudonym(
          clientIpFromHeaders(headers),
          scope,
          'qualified_scan',
          observedAt,
        )
        // Both layers of the budget live in guest-rate-limit-budgets.ts; the
        // PostgreSQL pressure twin below takes the network window with the Redis one.
        const { session: sessionLimits, networkPortal: networkPortalLimits } =
          QUALIFIED_SCAN_BUDGET
        const reportNetworkBudgetExhausted = () =>
          useCases.reportNetworkBudgetExhausted({ action: 'scan' })
        const rateResult = await checkLayeredGuestRateLimit({
          rateLimiter,
          keys: guestRateLimitKeys(
            'scan',
            session.sessionId,
            pseudonym,
            portal.portal.id,
          ),
          sessionLimits,
          networkPortalLimits,
        })
        if (!rateResult.allowed) {
          if (rateResult.backendStatus === 'unavailable') {
            await useCases.reportObservationLoss('scan')
          } else if (rateResult.layer === 'networkPortal') {
            reportNetworkBudgetExhausted()
          }
          setResponseHeader(
            'Retry-After',
            String(
              Math.max(
                1,
                Math.ceil((rateResult.resetAt.getTime() - clock().getTime()) / 1000),
              ),
            ),
          )
          throwContextError(
            'GuestError',
            { code: 'rate_limit_exceeded', message: 'Too many requests' },
            429,
          )
        }

        let pressureResult
        try {
          pressureResult = await useCases.consumeGuestNetworkPressure({
            ...scope,
            pseudonym,
            action: 'qualified_scan',
            ...networkPortalLimits,
          })
        } catch {
          await useCases.reportObservationLoss('scan')
          return { success: false, retryable: true }
        }
        if (!pressureResult.allowed) {
          reportNetworkBudgetExhausted()
          setResponseHeader(
            'Retry-After',
            String(
              Math.max(
                1,
                Math.ceil((pressureResult.resetAt.getTime() - clock().getTime()) / 1000),
              ),
            ),
          )
          throwContextError(
            'GuestError',
            { code: 'rate_limit_exceeded', message: 'Too many requests' },
            429,
          )
        }

        try {
          if (!(await shouldCountGuestVisit(headers, portal.organizationId)))
            return { success: true, retryable: false }
          const outcome = await useCases.recordScan({
            organizationId: organizationId(portal.organizationId),
            portalId: portalId(portal.portal.id),
            propertyId: propertyId(portal.propertyId),
            accessArtifactId: data.accessArtifactId
              ? portalAccessArtifactId(data.accessArtifactId)
              : null,
            publicationSnapshotId: portal.responseConfiguration.publicationSnapshotId,
            rawToken: data.token,
            sessionId: session.sessionId,
            userAgent: headers?.get('user-agent') ?? null,
            purpose: headers?.get('purpose') ?? null,
            secPurpose: headers?.get('sec-purpose') ?? null,
          })
          return {
            success: outcome !== 'failed' && outcome !== 'retryable',
            retryable: outcome === 'failed' || outcome === 'retryable',
          }
        } catch (e) {
          throwGuestFailure(e)
        }
      },
      'POST',
      'guest.recordScan',
    ),
  )

// ── getPublicPortal ────────────────────────────────────────────────

const publicPortalSchema = z.object({
  token: z.string().min(1).max(256),
  readMode: z.enum(['refresh', 'verify']).optional(),
  locale: guestLocaleSchema.optional(),
})

// Transient deny reasons: the capability may return without any tenant
// reconfiguration, so the guest gets the retryable copy rather than the flat
// "not available for this portal". Every other deny is a configuration answer.
const TRANSIENT_DENY_REASONS: Record<string, true> = {
  org_suspended: true,
  property_suspended: true,
  policy_unavailable: true,
}

const formAvailability = (decision: ExecutionDecision): GuestResponseFormAvailability =>
  decision.allowed
    ? 'available'
    : TRANSIENT_DENY_REASONS[decision.reason]
      ? 'unavailable'
      : 'permission_denied'

export const getPublicPortal = createServerFn({ method: 'GET' })
  .validator(guestPublicResponseValidator(publicPortalSchema))
  .handler(
    tracedHandler(
      async ({ data }) => {
        applyGuestPublicResponsePrivacy()
        const container = getContainer()
        const useCases = container.guestPublicApi.requests
        const { clock } = container
        try {
          const requestHeaders = await headersFromContext()
          const acceptLanguage = requestHeaders?.get('accept-language') ?? null
          // The cookie is verified against the scope of the admitted token, never
          // a scope the cookie names, so a signed preference from another Portal
          // can never influence this response. An explicit ?lang outranks it.
          let session = null as ReturnType<typeof useCases.guestSessions.verify>
          const portal = await useCases.getPublicPortal({
            token: data.token,
            preference: (admitted) => {
              session = useCases.guestSessions.verify(
                requestHeaders?.get('cookie') ?? '',
                {
                  organizationId: organizationId(admitted.organizationId),
                  propertyId: propertyId(admitted.propertyId),
                  portalId: portalId(admitted.portalId),
                },
              )
              return {
                requestedLocale: data.locale,
                sessionLocale:
                  data.locale === undefined ? (session?.guestLocale ?? null) : null,
                acceptLanguage,
              }
            },
          })
          // How printed codes are doing against the website address, on every line
          // this read logs. The shape only: the address is a credential.
          enrichSpan({ addressShape: portal.addressShape })
          const scope = {
            organizationId: organizationId(portal.organizationId),
            propertyId: propertyId(portal.propertyId),
            portalId: portalId(portal.portal.id),
          }
          // One instant for every decision on this read.
          const now = clock()
          const decision = await decidePublicExecution({
            action: 'public:portal.read',
            capability: 'portal.public_read',
            ...scope,
            now,
          })
          if (!decision.allowed) {
            throwContextError(
              'GuestError',
              { code: 'portal_not_found', message: 'Portal not found' },
              404,
            )
          }
          // A delayed receipt may arrive after another Portal has opened.
          // Its verification must never replace that visit or its language.
          // A normal refresh may renew an expired visit. Verification of a
          // replacement never issues one, even if cookies are disabled.
          if (!session) {
            const cookies = requestHeaders?.get('cookie') ?? ''
            if (
              data.readMode === 'verify' ||
              (data.readMode === 'refresh' &&
                useCases.guestSessions.hasActiveVisit(cookies))
            ) {
              throwContextError(
                'GuestError',
                { code: 'invalid_session', message: 'Guest visit ended' },
                400,
              )
            }
            const issued = useCases.guestSessions.issue(
              scope,
              portal.localization.selectedLocale,
              cookies,
              data.readMode,
            )
            session = issued.session
            setResponseHeader('Set-Cookie', [...issued.cookies])
          } else if (
            !data.readMode &&
            session.guestLocale !== portal.localization.selectedLocale
          ) {
            const selected = useCases.guestSessions.selectLocale(
              session,
              portal.localization.selectedLocale,
            )
            session = selected.session
            setResponseHeader('Set-Cookie', [...selected.cookies])
          }
          const response =
            (await useCases.responseLifecycle.getState(scope, session.sessionId)) ??
            (await useCases.responseCeiling.getDropped(scope, session))
          // The guest capability decisions the form needs up front. The
          // capability key distinguishes them even though they serve the same
          // read action. Resolved only AFTER the public_read deny above has thrown, so
          // a denied portal and a missing one remain indistinguishable (both
          // 404 with the same body); no new non-enumeration surface.
          const responseDecision = await decidePublicExecution({
            action: 'public:portal.read',
            capability: 'portal.guest_response',
            ...scope,
            now,
          })
          return toPublicPortalLoaderData(portal, {
            guestSession: { csrfNonce: session.csrfNonce },
            servedAt: now.toISOString(),
            response,
            responseForm: {
              availability: formAvailability(responseDecision),
            },
          })
        } catch (e) {
          throwGuestFailure(e)
        }
      },
      'GET',
      'guest.getPublicPortal',
    ),
  )

// ── resolvePublicPortalLink ───────────────────────────────────────
// Navigation for every Linktree tap, including without JavaScript. A GET
// deliberately never creates the Qualified Link Action product metric.

const resolveLinkSchema = z.object({
  token: z.string().min(1).max(256),
  linkId: z.string().min(1),
})

export const resolvePublicPortalLink = createServerFn({ method: 'GET' })
  .validator(guestPublicResponseValidator(resolveLinkSchema, { varyCookie: false }))
  .handler(
    tracedHandler(
      async ({ data }) => {
        applyGuestPublicResponsePrivacy({ varyCookie: false })
        const useCases = getContainer().guestPublicApi.requests
        try {
          return await useCases.resolvePortalLink({
            token: data.token,
            linkId: portalLinkId(data.linkId),
          })
        } catch (e) {
          throwGuestFailure(e)
        }
      },
      'GET',
      'guest.resolvePublicPortalLink',
    ),
  )
