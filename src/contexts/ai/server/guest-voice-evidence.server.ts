// The reader's Inbox side of Guest Voice, bound to the authenticated reader and one
// Property for one request. Opening an item is an Inbox read, which `dashboard.read` does
// not grant: the counts stay a dashboard read while every link and search follows this
// decision, asked once more after the read and before the reader's last check. A refusal
// stands for the rest of the request. No review text is read here; Review only confirms, without words, that a
// counted review is still the source it was counted at.
import { getContainer } from '#/composition'
import {
  getExecutionPolicy,
  refuseDecision,
  type ExecutionDecision,
} from '#/shared/auth/execution-policy'
import { throwContextError } from '#/shared/auth/server-errors'
import type { AuthContext } from '#/shared/domain/auth-context'
import { reviewId, type PropertyId } from '#/shared/domain/ids'
import { canForContext } from '#/shared/domain/permissions'
import {
  mayUsePermissionsOnProperties,
  type PropertyAccessLookup,
} from '#/shared/domain/property-access'
import { HTTP_STATUS } from '#/shared/http/status'
import { getLogger } from '#/shared/observability/logger'
import type { GuestVoiceDetailResult, GuestVoicePageRead } from '../guest-voice/contracts'
import { detailWithoutInboxSearch } from '../guest-voice/get-detail.server'
import type { GuestVoiceLinkAccess } from '../guest-voice/get-read-context.server'
import { withoutInboxSearch } from '../guest-voice/guest-voice-interactive.contracts'
import type { ExampleReaders } from '../guest-voice/guest-voice-v2-resolve.server'

/**
 * Identity's grants, as the shared permission check asks for them. Only an
 * Organization-wide question may be answered "every Property"; an assigned-set question
 * that comes back without a set grants nothing.
 */
function grantLookup(): PropertyAccessLookup {
  const { people } = getContainer().identityPublicApi
  return async (organizationId, userId, orgWide) => {
    const ids = await people.getAccessiblePropertyIds(organizationId, userId, orgWide)
    return ids === null && !orgWide ? [] : ids
  }
}

type SearchRefusal =
  | ExecutionDecision
  | 'scope_denied'
  | 'permission_denied'
  | 'policy_unavailable'

/**
 * Whether this reader may search the Inbox for this Property now: the interactive
 * `inbox.read` decision, then both `inbox.read` and `review.read` on the Property through
 * Identity's grants. Asked even when no example is wanted; a failed check grants nothing.
 */
async function guestVoiceInboxSearch(
  ctx: AuthContext,
  pid: PropertyId,
): Promise<'permitted' | SearchRefusal> {
  try {
    const decision = await getExecutionPolicy().decide({
      principal: { kind: 'user', ctx },
      action: 'inbox.read',
      organizationId: ctx.organizationId,
      propertyId: pid,
      executionKind: 'interactive',
      now: getContainer().clock(),
    })
    if (!decision.allowed) return decision
    const permitted = await mayUsePermissionsOnProperties(
      grantLookup(),
      ctx,
      ['inbox.read', 'review.read'],
      { organizationId: ctx.organizationId, propertyIds: [pid] },
    )
    if (permitted) return 'permitted'
    return canForContext(ctx, 'review.read') ? 'scope_denied' : 'permission_denied'
  } catch (error) {
    // No tenant identifier in a log field: the request id ties it to its read.
    getLogger().warn(
      error instanceof Error ? { err: error } : {},
      'Guest voice Inbox search check failed; links withheld',
    )
    return 'policy_unavailable'
  }
}

/**
 * The two lookups that turn counted reviews into links: the Inbox items this reader may
 * open (Inbox applies its own grants and answers nothing outside them), and Review's
 * text-free check that each is still exactly the source that was counted.
 */
function guestVoiceExampleReaders(
  ctx: AuthContext,
  pid: PropertyId,
): Pick<GuestVoiceLinkAccess, 'readers' | 'openItemIds'> {
  const { inboxPublicApi, reviewPublicApi } = getContainer()
  const lookup =
    (openOnly: boolean): ExampleReaders['inboxItemIds'] =>
    async (ids) => {
      const items = await inboxPublicApi.getReviewInboxItemIds(
        { propertyId: pid, reviewIds: ids.map(reviewId), ...(openOnly && { openOnly }) },
        ctx,
      )
      return new Map([...items].map(([review, item]): [string, string] => [review, item]))
    }
  return {
    openItemIds: lookup(true),
    readers: {
      inboxItemIds: lookup(false),
      currentSourceMembers: async (request) => {
        const result = await reviewPublicApi.readCurrentSourceMembers({
          organizationId: ctx.organizationId,
          propertyId: pid,
          sourceEpoch: request.sourceEpoch,
          timezone: request.timezone,
          candidates: request.candidates.map((candidate) => ({
            ...candidate,
            reviewId: reviewId(candidate.reviewId),
          })),
        })
        return result.status === 'checked'
          ? { status: 'checked', members: new Set<string>(result.members) }
          : { status: result.status }
      },
    },
  }
}

/**
 * The reader's Inbox side for one Property, for one request, as the Guest Voice reads take
 * it. A refusal stands for the rest of the request: a later decision that would permit (a
 * grant restored mid-read, a read tried again) never brings a link back, and nothing more
 * is asked.
 */
export function guestVoiceLinkAccess(
  ctx: AuthContext,
  pid: PropertyId,
  surface: 'evidence' | 'matching-reviews' = 'evidence',
): GuestVoiceLinkAccess {
  let refusal: SearchRefusal | undefined
  return {
    inboxSearch: async () => {
      if (!refusal) {
        const decision = await guestVoiceInboxSearch(ctx, pid)
        // A refusal found by a concurrent check stands over this one's permission.
        if (decision !== 'permitted') refusal ??= decision
      }
      // Only a stale set is local to this list. Access failures affect other Inbox reads.
      if (surface === 'matching-reviews' && refusal) {
        if (typeof refusal !== 'string') refuseDecision(refusal)
        throwContextError(
          'AuthError',
          { code: refusal, message: 'Inbox access could not be confirmed' },
          HTTP_STATUS.FORBIDDEN,
        )
      }
      return refusal ? 'denied' : 'permitted'
    },
    ...guestVoiceExampleReaders(ctx, pid),
  }
}

/**
 * The page as it may leave: the request's Inbox search decision asked once more, a full
 * page with its staff search and a page with nothing to link included. A refusal, a failed
 * check included, withdraws every link, date and search while the counts stay. It never
 * grants: a page already refused stays so without asking, and a variant without a period
 * (disabled, failed, an unknown total) holds nothing to withdraw and asks nothing.
 */
export async function releasableGuestVoicePage(
  page: GuestVoicePageRead,
  links: GuestVoiceLinkAccess,
): Promise<GuestVoicePageRead> {
  if (!('inboxSearch' in page)) return page
  if (page.inboxSearch === 'denied' || (await links.inboxSearch()) === 'denied')
    return withoutInboxSearch(page)
  return page
}

/**
 * The detail as it may leave, likewise for every answer of an authorised read: a topic, a
 * drawer without examples and an answer without a drawer can each say the refusal. A
 * disabled read (AI off, or no active consent) holds no link and asks nothing.
 */
export async function releasableGuestVoiceDetail(
  detail: GuestVoiceDetailResult,
  links: GuestVoiceLinkAccess,
): Promise<GuestVoiceDetailResult> {
  if (detail.status === 'disabled') return detail
  if (detail.inboxSearch === 'denied' || (await links.inboxSearch()) === 'denied')
    return detailWithoutInboxSearch(detail)
  return detail
}
