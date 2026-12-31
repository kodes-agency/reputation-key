import { randomUUID } from 'node:crypto'
import { requireExecutionAllowed } from '#/shared/auth/execution-policy'
import { createBetterAuthIdentityAdapter } from '#/contexts/identity/members/auth-identity.adapter.server'
import { createTanstackRequestContext } from '#/shared/auth/tanstack-request-context'
import { createBetterAuthSessionPort } from '#/shared/auth/better-auth-session'
import { buildIdentityContext, buildPlatformConsole } from '#/contexts/identity/build'
import { createStaffInvitationBudget } from '#/contexts/identity/staff/staff-invitation-budget.server'
import { INVITATION_EXPIRY_SECONDS } from '#/shared/auth/auth'
import { sendInvitationEmail, sendStaffCodeReadyEmail } from '#/shared/auth/emails'
import { organizationId, propertyId } from '#/shared/domain/ids'
import { reputationReplyScopeEffects } from './reply-scope-effects'
import type { CompositionRuntime, ContextWiringInput } from './runtime'
import type { buildPropertyContext } from '#/contexts/property/build'
import type { buildPortalContext } from '#/contexts/portal/build'
import type { MemberAuthorityLifecycle } from './member-authority-lifecycle'

const INVITATION_EXPIRY_MS = INVITATION_EXPIRY_SECONDS * 1000
const MS_PER_DAY = 86_400_000

const PROPERTY_ID_SHAPE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu

export function buildIdentityPorts({ options, db, logger }: CompositionRuntime) {
  // Identity port (adapter).
  // ARC-03-T13: the framework/provider seam is selected HERE and injected
  // everywhere else. No context and no other root line calls getRequest() or
  // the better-auth process singleton.
  const observeAbsentRequest = (err: unknown): void => {
    logger.debug({ err }, 'no server request context available, using empty headers')
  }
  const requestContext =
    options?.requestContext ?? createTanstackRequestContext({ observeAbsentRequest })
  const authSession =
    options?.authSession ?? createBetterAuthSessionPort({ requestContext })
  const identityPort = options?.identityPort ?? createBetterAuthIdentityAdapter(db)
  return { authSession, identityPort }
}

export function wireIdentity(
  { options, db, clock, logger, env, infra, replyBeta }: ContextWiringInput,
  { authSession, identityPort }: ReturnType<typeof buildIdentityPorts>,
  reconcileResponsibleManagerEligibility: MemberAuthorityLifecycle['reconcileResponsibleManagerEligibility'],
  getProperty: () => ReturnType<typeof buildPropertyContext>,
  getPortal: () => ReturnType<typeof buildPortalContext>,
) {
  const staffInvitationBudget = createStaffInvitationBudget(
    infra.rateLimiter,
    env.BETTER_AUTH_SECRET,
  )
  const identity = buildIdentityContext({
    replyEffects: reputationReplyScopeEffects,
    staffAccounts: {
      staffScanTargetsEnabled: env.STAFF_SCAN_TARGETS_ENABLED,
      authorizeProperty: (ctx, propertyId, action) =>
        requireExecutionAllowed({
          actor: ctx,
          propertyId,
          action,
          capability: 'staff.accounts',
        }),
      requirePublishedPersonalPortal: (tx, scope) =>
        getPortal().publicApi.management.requirePublishedPersonalPortal(tx, scope),
      archivePendingPass: async (tx, portalId, ctx) => {
        await getPortal().publicApi.management.archivePersonalPortalInTransaction(
          tx,
          { portalId },
          ctx,
        )
      },
      portals: {
        archiveForMemberDeparture: async (portalIdValue, ctx) => {
          await getPortal().publicApi.management.archivePersonalPortalForMemberDeparture(
            { portalId: portalIdValue },
            ctx,
          )
        },
        rename: (input, ctx, transaction) =>
          getPortal().publicApi.management.renamePersonalPortalLabels(
            input,
            ctx,
            transaction,
          ),
        check: async (input, ctx) => ({
          omittedLinks:
            (await getPortal().publicApi.management.checkPersonalPortalSource(input, ctx))
              ?.omittedLinks ?? [],
        }),
        create: async (input, ctx) => {
          const { creationDigest } =
            await getPortal().publicApi.management.createPersonalPortal(input, ctx)
          return { creationDigest }
        },
        issueCode: (portalIdValue, ctx) =>
          getPortal().publicApi.management.ensurePersonalPortalToken(
            { portalId: portalIdValue },
            ctx,
          ),
        publish: async (portalIdValue, ctx, sourcePortalId, creationDigest) => {
          await getPortal().publicApi.management.publishPortal(
            {
              portalId: portalIdValue,
              sourcePortalId: sourcePortalId ?? undefined,
              creationDigest,
            },
            ctx,
          )
        },
        archive: async (portalIdValue, ctx) => {
          await getPortal().publicApi.management.archivePersonalPortal(
            { portalId: portalIdValue },
            ctx,
          )
        },
      },
      spendInvitationBudget: staffInvitationBudget.spend,
      spendAddressCheckBudget: staffInvitationBudget.checkAddresses,
      invitationBudget: staffInvitationBudget.remaining,
      deliverAccess: async (row, access) => {
        if (!row.email) return
        const names = await getProperty().publicApi.getPropertyNames(
          organizationId(row.organizationId),
          [propertyId(row.propertyId)],
        )
        const propertyName = names[0]?.name ?? 'your Property'
        if (access.invited)
          await (options?.email ?? sendInvitationEmail)({
            email: row.email,
            invitedByUsername: 'Your manager',
            organizationName: propertyName,
            inviteLink: new URL(
              `/accept-invitation?id=${row.invitationId}`,
              env.BETTER_AUTH_URL,
            ).href,
            role: 'Member',
            propertyNames: [],
            expiresInDays: INVITATION_EXPIRY_MS / MS_PER_DAY,
          })
        else
          await sendStaffCodeReadyEmail(
            row.email,
            propertyName,
            new URL('/login', env.BETTER_AUTH_URL).href,
          )
      },
    },
    db,
    identityPort,
    clock,
    idGen: randomUUID,
    authSession,
    // Late-bound: the shared object store is built with Portal, below.
    deleteAssetObject: (key) => getPortal().uploads.storage.deleteObject(key),
    listAssetObjects: (prefix, maxKeys, startAfter) =>
      getPortal().uploads.storage.listObjects(prefix, maxKeys, startAfter),
    sendEmail: options?.email ?? sendInvitationEmail,
    baseUrl: env.BETTER_AUTH_URL,
    invitationExpiresInMs: INVITATION_EXPIRY_MS,
    // Late-bound like the policy check below. Invitations store Property ids
    // as free text; only a UUID can name a Property row.
    propertyNames: (orgId, ids) =>
      getProperty().publicApi.getPropertyNames(
        organizationId(orgId),
        ids.filter((id) => PROPERTY_ID_SHAPE.test(id)).map(propertyId),
      ),
    logger,
    betaFeedbackHmacSecret: env.BETTER_AUTH_SECRET,
    policy: { env, aiRuntimePolicy: replyBeta.policyFor },
    reconcileResponsibleManagerEligibility,
  })

  return identity
}

export function buildIdentityPlatform({
  db,
  clock,
  logger,
  options,
  env,
}: CompositionRuntime) {
  return buildPlatformConsole({
    db,
    clock,
    idGen: randomUUID,
    logger,
    sendEmail: options?.email ?? sendInvitationEmail,
    baseUrl: env.BETTER_AUTH_URL,
    invitationExpiresInMs: INVITATION_EXPIRY_MS,
  })
}
