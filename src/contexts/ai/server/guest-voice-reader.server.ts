// The last step before a Guest Voice answer leaves: the reader it was read for is still the
// one signed in. The tenant context is resolved once and kept for the whole request, so a
// session ended, an Organization switched, a membership removed or a role changed during a
// read of several seconds would otherwise go unseen. This reads the live session and member
// again with the request's own headers and compares identity only; what that reader may do
// is the execution policy's, asked once more for the same context.
import { getAuth } from '#/shared/auth/auth'
import { throwAuthError } from '#/shared/auth/auth-errors'
import { requireExecutionAllowed } from '#/shared/auth/execution-policy'
import { resolveSessionOrganization } from '#/shared/auth/session-organization'
import type { AuthContext } from '#/shared/domain/auth-context'
import type { PropertyId } from '#/shared/domain/ids'
import { toDomainRole } from '#/shared/domain/roles'

const READER_CHANGED = 'The signed-in reader changed during the read'

/**
 * Throws, and releases nothing, unless the session, its sole Organization and the member
 * behind them are still the reader the request was resolved as, and that reader may still
 * read the Property's dashboard (suspension and grants). `headers` are the ones the reader
 * was first resolved from. A session gone or a membership removed is refused by the session
 * check itself, with its own reason.
 */
export async function requireSameGuestVoiceReader(
  headers: Headers,
  reader: AuthContext,
  propertyId: PropertyId,
): Promise<void> {
  const { session, activeOrgId } = await resolveSessionOrganization(headers)
  if (session.user.id !== reader.userId || activeOrgId !== reader.organizationId)
    throwAuthError('forbidden', READER_CHANGED)
  const member = await getAuth().api.getActiveMember({ headers })
  if (
    !member ||
    member.userId !== reader.userId ||
    member.organizationId !== reader.organizationId ||
    toDomainRole(member.role) !== reader.role
  )
    throwAuthError('forbidden', READER_CHANGED)
  await requireExecutionAllowed({ actor: reader, action: 'dashboard.read', propertyId })
}
