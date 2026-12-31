// Expected 4xx responses are product/security outcomes, not issues.
//
// One rule for every capture path: the Nitro error hook, Sentry's server
// function middleware (`beforeSend` on the server), and the browser SDK
// (`beforeSend` on the client). A wrong password, an expired session, or a
// property outside the caller's organization must never page the owner.

/** HTTP status carried by a thrown error: `status` (ours) or `statusCode` (h3). */
export function httpStatus(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null) return undefined
  const candidate = error as { status?: unknown; statusCode?: unknown }
  if (typeof candidate.statusCode === 'number') return candidate.statusCode
  return typeof candidate.status === 'number' ? candidate.status : undefined
}

export function isExpectedRefusal(error: unknown): boolean {
  const status = httpStatus(error)
  return status !== undefined && status < 500
}

/** The session lost its organization. Other 400/409 errors do not revoke access. */
export function isOrganizationSessionChange(error: unknown): boolean {
  const code = (error as { code?: unknown } | null | undefined)?.code
  return code === 'no_active_org' || code === 'organization_membership_conflict'
}

export function isReadAccessRefusal(error: unknown): boolean {
  const status = httpStatus(error)
  return status === 401 || status === 403 || isOrganizationSessionChange(error)
}

/** Unmount an editor if access ended or the record is no longer available.
 * A failed background refresh alone can keep its unsaved choices. */
export function isUnavailableRead(error: unknown): boolean {
  const status = httpStatus(error)
  // A failed property lookup also returns 403. Retry the read and keep an
  // existing draft until the server can decide whether access has ended.
  if (status === 403 && (error as { code?: unknown }).code === 'policy_unavailable')
    return false
  return isReadAccessRefusal(error) || status === 404 || status === 410
}
