import { createHmac, timingSafeEqual } from 'node:crypto'
import {
  buildCookieAttributes,
  buildSetCookieHeader,
  createSession,
  isSessionValid,
  SESSION_COOKIE_NAME,
  type GuestSession,
  type SessionCookieAttributes,
} from '../domain/guest-session'
import type {
  RateLimitCheckOptions,
  RateLimiter,
  RateLimitResult,
} from '#/shared/rate-limit/middleware'
import { guestSessionId, organizationId, portalId, propertyId } from '#/shared/domain/ids'
import { parseGuestLocale, type GuestLocale } from '#/shared/domain/guest-locale'

export type GuestSessionScope = Readonly<{
  organizationId: string
  propertyId: string
  portalId: string
}>

export type GuestSessionManager = Readonly<{
  rememberDroppedResponse(
    session: GuestSession,
    rating: number,
    submittedAt: Date,
  ): Readonly<{
    session: GuestSession
    cookies: readonly [string, string, string]
  }>
  issue(
    scope: GuestSessionScope,
    guestLocale?: GuestLocale,
    previousCookies?: string,
    mode?: 'refresh',
  ): Readonly<{
    session: GuestSession
    cookies: readonly [string, string, string, ...string[]]
  }>
  restart(
    previous: GuestSession,
  ): Readonly<{ session: GuestSession; cookies: readonly string[] }>
  /** Re-sign the same scoped identity with the guest's explicit/effective locale. */
  selectLocale(
    session: GuestSession,
    guestLocale: GuestLocale,
  ): Readonly<{ session: GuestSession; cookies: readonly [string, string, string] }>
  /** Re-sign the same recovery identity only until an existing domain deadline. */
  renewUntil(
    session: GuestSession,
    expiresAt: Date,
  ): Readonly<{
    session: GuestSession
    cookies: readonly [string, string, string]
  }> | null
  hasActiveVisit(cookieHeader: string): boolean
  verify(cookieHeader: string, scope: GuestSessionScope): GuestSession | null
  verifyCsrf(session: GuestSession, presented: string): boolean
}>

type SignedSessionPayload = Readonly<{
  v: 1
  sid: string
  csrf: string
  org: string
  property: string
  portal: string
  started?: string
  restarted?: true
  automatic?: true
  issued: string
  expires: string
  /** Optional for backward compatibility with already-issued v1 cookies. */
  locale?: GuestLocale
  dropped?: GuestSession['droppedResponse']
}>

function readDroppedResponse(
  dropped: SignedSessionPayload['dropped'],
): GuestSession['droppedResponse'] {
  if (
    dropped &&
    Number.isInteger(dropped.rating) &&
    dropped.rating >= 1 &&
    dropped.rating <= 5 &&
    Number.isFinite(Date.parse(dropped.submittedAt))
  ) {
    return dropped
  }
  return undefined
}

const RESTART_PREFIX = 'rk_guest_restart_'

function cookieName(session: GuestSession) {
  if (session.automatic && session.startedAt)
    return `${RESTART_PREFIX}refresh_${session.startedAt.getTime()}`
  return session.restarted && session.startedAt
    ? `${RESTART_PREFIX}${session.startedAt.getTime()}`
    : SESSION_COOKIE_NAME
}

function readCookie(cookieHeader: string, name: string): string | null {
  for (const part of cookieHeader.split(';')) {
    const separator = part.indexOf('=')
    if (separator < 0) continue
    if (part.slice(0, separator).trim() !== name) continue
    try {
      return decodeURIComponent(part.slice(separator + 1).trim())
    } catch {
      return null
    }
  }
  return null
}

function scopedCookies(attrs: SessionCookieAttributes) {
  return [
    buildSetCookieHeader(attrs),
    buildSetCookieHeader({ ...attrs, path: '/_serverFn/' }),
    buildSetCookieHeader({ ...attrs, path: '/api/public/p/' }),
  ] as const
}

export function createGuestSessionManager(
  input: Readonly<{
    secret: string
    secureCookies: boolean
    clock: () => Date
    randomId: () => string
  }>,
): GuestSessionManager {
  if (Buffer.byteLength(input.secret, 'utf8') < 16) {
    throw new Error('Guest session secret must contain at least 16 bytes')
  }
  const randomId = input.randomId
  const sign = (payload: string) =>
    createHmac('sha256', input.secret).update(payload).digest('base64url')
  const serialize = (session: GuestSession) => {
    const payload: SignedSessionPayload = {
      v: 1,
      sid: session.sessionId,
      csrf: session.csrfNonce,
      org: session.organizationId,
      property: session.propertyId,
      portal: session.portalId,
      started: session.startedAt?.toISOString(),
      restarted: session.restarted,
      automatic: session.automatic,
      issued: session.issuedAt.toISOString(),
      expires: session.expiresAt.toISOString(),
      ...(session.guestLocale ? { locale: session.guestLocale } : {}),
      ...(session.droppedResponse ? { dropped: session.droppedResponse } : {}),
    }
    const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url')
    const cookieAttrs = buildCookieAttributes(session, input.secureCookies)
    const signedValue = `${encoded}.${sign(encoded)}`
    return {
      session,
      cookies: scopedCookies({
        ...cookieAttrs,
        name: cookieName(session),
        value: signedValue,
      }),
    }
  }

  const freshSession = (scope: GuestSessionScope, guestLocale?: GuestLocale) =>
    createSession({
      sessionId: guestSessionId(randomId()),
      csrfNonce: randomId(),
      organizationId: organizationId(scope.organizationId),
      propertyId: propertyId(scope.propertyId),
      portalId: portalId(scope.portalId),
      guestLocale,
      now: input.clock(),
    })

  const verify = (raw: string | null): GuestSession | null => {
    if (!raw) return null
    const separator = raw.lastIndexOf('.')
    if (separator < 1) return null
    const encoded = raw.slice(0, separator)
    const presented = Buffer.from(raw.slice(separator + 1), 'base64url')
    const expected = Buffer.from(sign(encoded), 'base64url')
    if (presented.length !== expected.length || !timingSafeEqual(presented, expected)) {
      return null
    }

    try {
      const payload = JSON.parse(
        Buffer.from(encoded, 'base64url').toString('utf8'),
      ) as Partial<SignedSessionPayload>
      if (
        payload.v !== 1 ||
        typeof payload.sid !== 'string' ||
        typeof payload.csrf !== 'string' ||
        typeof payload.org !== 'string' ||
        typeof payload.property !== 'string' ||
        typeof payload.portal !== 'string' ||
        typeof payload.issued !== 'string' ||
        typeof payload.expires !== 'string'
      ) {
        return null
      }
      const droppedResponse = readDroppedResponse(payload.dropped)
      const session: GuestSession = {
        ...(payload.restarted === true ? { restarted: true } : {}),
        ...(payload.automatic === true ? { automatic: true } : {}),
        ...(droppedResponse ? { droppedResponse } : {}),
        sessionId: guestSessionId(payload.sid),
        csrfNonce: payload.csrf,
        organizationId: organizationId(payload.org),
        propertyId: propertyId(payload.property),
        portalId: portalId(payload.portal),
        startedAt: new Date(payload.started ?? payload.issued),
        issuedAt: new Date(payload.issued),
        expiresAt: new Date(payload.expires),
        guestLocale: parseGuestLocale(payload.locale),
      }
      if (
        !Number.isFinite(session.startedAt?.getTime()) ||
        !Number.isFinite(session.issuedAt.getTime()) ||
        !Number.isFinite(session.expiresAt.getTime()) ||
        !isSessionValid(session, input.clock())
      ) {
        return null
      }
      return session
    } catch {
      return null
    }
  }

  function latest(cookieHeader: string) {
    // A refresh and an explicit page can both leave after expiry. Prefer
    // the explicit visit, then the latest signed start within each kind.
    let current = verify(readCookie(cookieHeader, SESSION_COOKIE_NAME))
    for (const pair of cookieHeader.split(';')) {
      const name = pair.slice(0, pair.indexOf('=')).trim()
      if (!name.startsWith(RESTART_PREFIX)) continue
      const candidate = verify(readCookie(pair, name))
      if (!candidate?.startedAt || cookieName(candidate) !== name) continue
      if (current && candidate.automatic !== current.automatic) {
        if (current.automatic) current = candidate
      } else if (!current?.startedAt || candidate.startedAt > current.startedAt)
        current = candidate
    }
    return current
  }

  const expire = (previous: GuestSession) =>
    scopedCookies({
      ...buildCookieAttributes(previous, input.secureCookies),
      name: cookieName(previous),
      value: '',
      maxAge: 0,
    })

  // Both Start over and a change of portal end the previous visit. Advance
  // its generation even within one clock tick, so a delayed write for an
  // older visit can never replace the current one on any of the three paths.
  function replaceVisit(previous: GuestSession, fresh: GuestSession) {
    const previousStart = previous.startedAt ?? previous.issuedAt
    const session: GuestSession = {
      ...fresh,
      restarted: true,
      startedAt: new Date(
        Math.max(fresh.issuedAt.getTime(), previousStart.getTime() + 1),
      ),
    }
    return {
      session,
      cookies: [...serialize(session).cookies, ...expire(previous)] as const,
    }
  }

  return {
    rememberDroppedResponse: (session, rating, submittedAt) => {
      if (
        !Number.isInteger(rating) ||
        rating < 1 ||
        rating > 5 ||
        !Number.isFinite(submittedAt.getTime())
      ) {
        throw new Error('Invalid dropped response receipt')
      }
      return serialize({
        ...session,
        issuedAt: input.clock(),
        expiresAt: new Date(submittedAt.getTime() + 24 * 60 * 60 * 1000),
        droppedResponse: { rating, submittedAt: submittedAt.toISOString() },
      })
    },
    issue: (scope, guestLocale, previousCookies, mode) => {
      const previous = previousCookies && latest(previousCookies)
      const fresh = freshSession(scope, guestLocale)
      if (previous) return replaceVisit(previous, fresh)
      // A renewal and an explicit page open can both start after expiry.
      // Keep the renewal under its own visit name so a late response cannot
      // overwrite the explicit visit.
      return serialize(mode === 'refresh' ? { ...fresh, automatic: true } : fresh)
    },
    restart: (previous) => replaceVisit(previous, freshSession(previous)),
    selectLocale: (session, guestLocale) =>
      serialize({
        ...session,
        guestLocale,
        // Cookie Max-Age is relative to this response. Advancing issuedAt keeps
        // the browser lifetime aligned with the unchanged signed deadline.
        issuedAt: input.clock(),
      }),

    renewUntil: (session, expiresAt) => {
      const now = input.clock()
      if (
        expiresAt.getTime() <= now.getTime() ||
        expiresAt.getTime() - now.getTime() > 24 * 60 * 60 * 1000
      ) {
        return null
      }
      return serialize({ ...session, issuedAt: now, expiresAt })
    },

    hasActiveVisit: (cookieHeader) => latest(cookieHeader) !== null,
    verify: (cookieHeader, scope) => {
      const session = latest(cookieHeader)
      return session &&
        session.organizationId === scope.organizationId &&
        session.propertyId === scope.propertyId &&
        session.portalId === scope.portalId
        ? session
        : null
    },
    verifyCsrf: (session, presented) => {
      const expected = createHmac('sha256', input.secret)
        .update(session.csrfNonce)
        .digest()
      const actual = createHmac('sha256', input.secret).update(presented).digest()
      return timingSafeEqual(expected, actual)
    },
  }
}
export function guestRateLimitKey(
  kind: 'scan' | 'response' | 'click',
  sessionId: string,
): string {
  return `${kind}:${sessionId}`
}

export function guestRateLimitKeys(
  kind: 'scan' | 'response' | 'click',
  sessionId: string,
  ipHash: string,
  portalId: string,
): Readonly<{ session: string; networkPortal: string }> {
  return {
    session: guestRateLimitKey(kind, sessionId),
    networkPortal: `${kind}:network:${ipHash}:portal:${portalId}`,
  }
}

/** The answer of the layer that decided, so a caller can tell a device from a venue. */
export type LayeredRateLimitResult = RateLimitResult &
  Readonly<{ layer: 'session' | 'networkPortal' }>

export async function checkLayeredGuestRateLimit(
  input: Readonly<{
    rateLimiter: RateLimiter
    keys: Readonly<{ session: string; networkPortal: string }>
    sessionLimits: RateLimitCheckOptions
    networkPortalLimits: RateLimitCheckOptions
  }>,
): Promise<LayeredRateLimitResult> {
  const sessionResult = await input.rateLimiter.check(
    input.keys.session,
    input.sessionLimits,
  )
  if (!sessionResult.allowed) return { ...sessionResult, layer: 'session' }
  const networkResult = await input.rateLimiter.check(
    input.keys.networkPortal,
    input.networkPortalLimits,
  )
  return { ...networkResult, layer: 'networkPortal' }
}
