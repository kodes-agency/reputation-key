import type { QueryClient } from '@tanstack/react-query'
import { createKeys } from '#/shared/queries/query-keys'
import { shellCheckSide, shellContextKeys } from '#/shared/queries/shell-context-cache'
import { fetchRemembered } from '#/shared/shell-context/fetch-remembered'
import { redirect, isRedirect } from '@tanstack/react-router'
import { roleUnavailable } from '#/shared/auth/route-notice'
import { getSession } from '#/shared/auth/auth.functions'
import { getMyStaffHome } from '#/contexts/identity/server/staff-self'
import { httpStatus } from '#/shared/security/expected-refusal'

export async function staffHomeEntry(
  href: string,
  client?: QueryClient,
  surface: 'standalone' | 'embedded' = 'standalone',
) {
  function missingAccess() {
    // Manager access survives losing a staff assignment. The manager layout
    // has already admitted this session and can show a way back.
    if (surface === 'embedded')
      return roleUnavailable('My code', 'properties', 'a personal code')
    // Staff have no manager shell to return to.
    // eslint-disable-next-line ui-pattern/unavailable-redirect
    return redirect({ to: '/unavailable', search: { reason: 'workspace_access' } })
  }

  try {
    const remembered = client && shellCheckSide() === 'browser' ? client : undefined
    const session = remembered
      ? await fetchRemembered(remembered, shellContextKeys.session(), () => getSession())
      : await getSession()
    if (!session) {
      client?.removeQueries({ queryKey: shellContextKeys.session() })
      throw redirect({ to: '/login', search: { redirect: href } })
    }
    const home = remembered
      ? await fetchRemembered(
          remembered,
          createKeys({
            userId: session.user.id,
            organizationId: null,
          }).staffSelfKeys.home(session.user.id),
          () => getMyStaffHome(),
        )
      : await getMyStaffHome()
    if (home.participations.length === 0) {
      throw missingAccess()
    }
    return { staffHome: home, staffUserId: session.user.id }
  } catch (error) {
    if (isRedirect(error)) throw error
    if (httpStatus(error) === 401) {
      throw redirect({ to: '/login', search: { redirect: href } })
    }
    const status = httpStatus(error)
    if (status === 400 || status === 403 || status === 404) {
      throw missingAccess()
    }
    throw error
  }
}
