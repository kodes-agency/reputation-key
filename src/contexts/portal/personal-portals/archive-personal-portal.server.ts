import { transactionAsDatabase } from '#/shared/db/transaction-database'
import type { Tx } from '#/shared/outbox/commit'
import { createPortalRepository } from '../publication/portal-repository.server'
import { createAtomicPortalCommandStore } from '../publication/portal-command-store.server'
import type { AuthContext } from '#/shared/domain/auth-context'
import { portalId } from '#/shared/domain/ids'
import { loadPortalOrThrow } from '../publication/load-accessible-portal.server'
import { portalError } from '../domain/errors'
import { archiveLoadedPortal } from '../publication/portal-intents.server'
import type { PortalIntentDeps } from '../publication/portal-change.server'

export const archivePersonalPortal =
  (deps: PortalIntentDeps, memberDeparture = false) =>
  async (input: Readonly<{ portalId: string }>, ctx: AuthContext) => {
    const portal = memberDeparture
      ? await deps.portalRepo.findById(ctx.organizationId, portalId(input.portalId))
      : await loadPortalOrThrow(deps, ctx, portalId(input.portalId), {
          permission: 'staff.remove',
          forbiddenMessage: 'This account cannot remove staff',
        })
    if (!portal)
      throw portalError('portal_not_found', 'Portal not found in this Organization')
    if (portal.kind !== 'personal')
      throw portalError(
        'forbidden',
        'Only a personal Portal can be removed through Staff',
      )
    if (portal.publicationState === 'archived') return portal
    return archiveLoadedPortal(deps, ctx, portal)
  }

/** Identity locks the pending invitation and its exact Portal reference. The
 * Portal read, revision guard, activation close and facts share that transaction
 * so a declined replacement always leaves the original pass usable.
 */
export const archivePersonalPortalInTransaction =
  (deps: PortalIntentDeps, guard: Parameters<typeof createAtomicPortalCommandStore>[1]) =>
  async (tx: Tx, input: Readonly<{ portalId: string }>, ctx: AuthContext) => {
    const db = transactionAsDatabase(tx)
    return archivePersonalPortal({
      ...deps,
      portalRepo: createPortalRepository(db),
      commandStore: createAtomicPortalCommandStore(db, guard),
    })(input, ctx)
  }
