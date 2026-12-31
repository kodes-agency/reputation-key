import { hashKey, queryOptions, type QueryClient } from '@tanstack/react-query'
import {
  GUEST_VOICE_CONTRACT,
  guestVoiceDetailKey,
  guestVoicePageKey,
  guestVoiceReadRange,
  type GuestVoiceDetailResult,
  type GuestVoiceDates,
  type GuestVoiceDetailTarget,
  type GuestVoiceReaderScope,
} from '#/contexts/ai/guest-voice/contracts'
import { checkGuestVoiceDetail } from '#/contexts/ai/guest-voice/guest-voice-interactive.contracts'
import {
  currentGuestVoiceReadNumber,
  guestVoiceReadFence,
  GuestVoiceReadRetired,
  guestVoiceRequestError,
  incompatibleGuestVoiceAnswer,
  loadGuestVoicePage,
  settleGuestVoiceDetail,
} from '#/contexts/ai/guest-voice/ui/guest-voice-reads'
import type { GuestVoiceRange } from '#/shared/dashboard/dashboard-range'
import { dashboardKeys } from '#/shared/queries/query-keys'
import type { TenantScope } from '#/shared/queries/tenant-scope'
import { guestVoiceFns } from './-guest-voice-fns'

/**
 * The route loader's read of the shared Guest Voice page (the Overview reads the same
 * `auto` entry through the same reader), counted once by the visit that follows.
 */
export function loadPropertyGuestVoicePage(
  client: QueryClient,
  input: Readonly<{
    scope: TenantScope
    propertyId: string
    range: GuestVoiceRange
    dates?: GuestVoiceDates
  }>,
): Promise<void> {
  return loadGuestVoicePage(client, {
    ...input,
    getPage: guestVoiceFns.getGuestVoicePage,
  })
}

/** One detail read, bound to the accepted page read it was opened from. */
export type GuestVoiceDetailRequest = Readonly<{
  scope: GuestVoiceReaderScope
  propertyId: string
  range: GuestVoiceRange
  dates?: GuestVoiceDates
  /** The accepted page read the detail belongs to. */
  readNumber: number
  startLocalDate: string
  endLocalDate: string
  target: GuestVoiceDetailTarget
}>

async function readDetail(
  client: QueryClient,
  signal: AbortSignal,
  request: GuestVoiceDetailRequest,
): Promise<GuestVoiceDetailResult> {
  const { scope, propertyId, readNumber, startLocalDate, endLocalDate, target } = request
  const range = guestVoiceReadRange(request.range)
  const current = guestVoiceReadFence(client, propertyId, scope)
  const pageKey = guestVoicePageKey({ ...scope, propertyId, range, dates: request.dates })
  // Cancelled, or an older page read than the one shown: its answer is not drawn.
  const superseded = () =>
    signal.aborted || currentGuestVoiceReadNumber(client, pageKey) !== readNumber
  let answer: unknown
  try {
    answer = await guestVoiceFns.getGuestVoiceDetail({
      data: {
        propertyId,
        range,
        ...(request.dates ? { pinned: true as const } : {}),
        startLocalDate,
        endLocalDate,
        target,
        contract: GUEST_VOICE_CONTRACT,
      },
      signal,
    })
  } catch (error) {
    if (!current() || superseded()) throw new GuestVoiceReadRetired('Detail read retired')
    // An older server refusing the contract marker reads as the stale-client refusal.
    throw guestVoiceRequestError(error)
  }
  // A retired reader scope, or a property cleared since: nothing of it applies now.
  if (!current()) throw new GuestVoiceReadRetired('Detail read retired')
  const check = checkGuestVoiceDetail(answer, {
    propertyId,
    startLocalDate,
    endLocalDate,
    target,
  })
  if (!check.ok) {
    if (superseded()) throw new GuestVoiceReadRetired('Detail read retired')
    throw incompatibleGuestVoiceAnswer()
  }
  // A refusal of search or disabled analysis withdraws across the property even from a
  // superseded read, before any agreement with the page is weighed.
  const detail = settleGuestVoiceDetail(
    client,
    scope,
    propertyId,
    hashKey(detailKeyOf(request)),
    check.value,
  )
  if (superseded()) throw new GuestVoiceReadRetired('Detail read retired')
  return detail
}

/** The detail key of a request: its reader scope flattened into the key's parts. */
function detailKeyOf(request: GuestVoiceDetailRequest) {
  const { scope, ...detail } = request
  return guestVoiceDetailKey({
    readerId: scope.readerId,
    organizationId: scope.organizationId,
    ...detail,
  })
}

/**
 * A Guest Voice detail, keyed by reader, Organization, property, range, page read
 * number, exact dates and the full target: a newer page read, other bounds or another
 * target never share an answer. Cancellation reaches the request; nothing is kept
 * once the sheet stops observing it.
 */
export function propertyGuestVoiceDetailQuery(request: GuestVoiceDetailRequest) {
  return queryOptions({
    queryKey: detailKeyOf(request),
    queryFn: ({ signal, client }) => readDetail(client, signal, request),
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  })
}

/** Google's own figures: an independent read, untouched by Guest Voice's reads. */
export const propertyGuestVoiceGoogleQuery = (propertyId: string) =>
  queryOptions({
    queryKey: dashboardKeys.property({ propertyId, view: 'google-numbers' }),
    queryFn: () => guestVoiceFns.getGuestVoiceGoogle({ data: { propertyId } }),
    staleTime: 30_000,
    retry: false,
  })
