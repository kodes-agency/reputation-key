// What a property's Guest Voice answers may no longer show once an answer has said so:
// Inbox search refused (by a page or by any detail, whatever its agreement with the
// page) or analysis disabled. Kept per query client, reader, Organization and property.
// A withdrawal applies at once to every cached page and detail of the property (both
// views), to reads still in flight when they land, and to any state written back
// later (a cancelled read reverting to what it held). Only a page read begun after the
// last withdrawal can lift it, by answering otherwise. Withdrawing search keeps every
// read number and timer; disabled analysis evicts what no view shows, hides the rest
// behind the marked disabled answer and stops the timers. No React here.
import type { Query, QueryClient } from '@tanstack/react-query'
import { aiKeys } from '#/shared/queries/query-keys'
import {
  GUEST_VOICE_CONTRACT,
  type GuestVoiceDetailResult,
  type GuestVoicePageRead,
  type GuestVoiceReaderScope,
} from '../contracts'
import {
  guestVoiceDetailRefusesSearch,
  withoutInboxSearch,
} from '../guest-voice-interactive.contracts'
import {
  guestVoiceKeyParts,
  type GuestVoicePageEntry,
} from '../guest-voice-reads.contracts'
import {
  isTrustedGuestVoiceData,
  stopGuestVoiceSchedules,
  touchGuestVoiceVisits,
} from './guest-voice-read-visits'

type Withdrawal = Readonly<{
  /** Inbox search refused: no item id, search scope, recent row or staff link. */
  search: boolean
  /** Analysis disabled: nothing but the marked disabled answer. */
  disabled: boolean
  /** Raised by every withdrawal and never lowered: a read begun before it is stale. */
  generation: number
}>

type Withdrawals = Map<string, Withdrawal>

const registry = new WeakMap<QueryClient, Withdrawals>()

type PropertyOf = Readonly<{
  readerId: string
  organizationId: string
  propertyId: string
}>

function keyOf(parts: PropertyOf): string {
  return JSON.stringify([parts.readerId, parts.organizationId, parts.propertyId])
}

function disabledPage(): GuestVoicePageRead {
  return { contract: GUEST_VOICE_CONTRACT, status: 'disabled' }
}

function disabledDetail(): GuestVoiceDetailResult {
  return { contract: GUEST_VOICE_CONTRACT, status: 'disabled' }
}

/** A period answer that still offers Inbox search. */
function offersSearch(page: GuestVoicePageRead): boolean {
  return 'inboxSearch' in page && page.inboxSearch === 'permitted'
}

function pageWithin(
  page: GuestVoicePageRead,
  withdrawal: Withdrawal | undefined,
): GuestVoicePageRead {
  if (withdrawal?.disabled) return page.status === 'disabled' ? page : disabledPage()
  if (withdrawal?.search && offersSearch(page)) return withoutInboxSearch(page)
  return page
}

function detailWithin(
  detail: GuestVoiceDetailResult,
  withdrawal: Withdrawal | undefined,
): GuestVoiceDetailResult {
  if (withdrawal?.disabled) {
    return detail.status === 'disabled' ? detail : disabledDetail()
  }
  // A topic, or an answer without evidence, comes back as it was.
  if (withdrawal?.search && !guestVoiceDetailRefusesSearch(detail)) {
    return withoutInboxSearch(detail)
  }
  return detail
}

/** Bring one cached page or detail within what its property withdrew. */
function enforce(withdrawals: Withdrawals, query: Query): void {
  const parts = guestVoiceKeyParts(query.queryKey)
  if (!parts) return
  const withdrawal = withdrawals.get(keyOf(parts))
  if (!withdrawal || (!withdrawal.search && !withdrawal.disabled)) return
  const { data } = query.state
  // Data the guard refuses is never shown, and goes on the next entry.
  if (data === undefined || !isTrustedGuestVoiceData(query.queryKey, data)) return
  let within: unknown
  if (parts.kind === 'page') {
    const entry = data as GuestVoicePageEntry
    const page = pageWithin(entry.page, withdrawal)
    within = page === entry.page ? entry : { readNumber: entry.readNumber, page }
  } else {
    within = detailWithin(data as GuestVoiceDetailResult, withdrawal)
  }
  // The same read number and update time: no read is counted and no timer moves.
  if (within !== data) query.setState({ data: within })
}

function withdrawalsOf(client: QueryClient): Withdrawals {
  const known = registry.get(client)
  if (known) return known
  const withdrawals: Withdrawals = new Map()
  registry.set(client, withdrawals)
  // Whatever writes an entry later (a landing read, a cancelled one reverting, a
  // hydration) writes within the property's withdrawal.
  client.getQueryCache().subscribe((event) => {
    if (event.type === 'added' || event.type === 'updated')
      enforce(withdrawals, event.query)
  })
  return withdrawals
}

/**
 * Withdraw Inbox search, or everything (analysis disabled), from a property for this
 * reader and Organization, at once and in both views. `reading`: the query whose own
 * answer said so, which is never evicted under its reader.
 */
function withdraw(
  client: QueryClient,
  scope: GuestVoiceReaderScope,
  propertyId: string,
  what: 'search' | 'disabled',
  reading: string,
): void {
  const withdrawals = withdrawalsOf(client)
  const key = keyOf({ ...scope, propertyId })
  const previous = withdrawals.get(key)
  withdrawals.set(key, {
    search: what === 'search' || (previous?.search ?? false),
    disabled: what === 'disabled' || (previous?.disabled ?? false),
    generation: (previous?.generation ?? 0) + 1,
  })
  if (what === 'disabled') stopGuestVoiceSchedules(client, scope, propertyId)
  const cache = client.getQueryCache()
  for (const query of cache.findAll({
    queryKey: aiKeys.guestVoiceV2Property(propertyId),
  })) {
    const parts = guestVoiceKeyParts(query.queryKey)
    // Another reader's or Organization's entries are theirs (and retired on entry).
    if (!parts || keyOf(parts) !== key) continue
    if (
      what === 'disabled' &&
      query.queryHash !== reading &&
      query.getObserversCount() === 0
    ) {
      cache.remove(query)
      continue
    }
    enforce(withdrawals, query)
  }
  touchGuestVoiceVisits(client)
}

/**
 * What a page read's answer becomes when it lands, fixed when the read starts. A
 * withdrawal made while it ran applies to it: it may predate the refusal. Otherwise the
 * answer decides: a search refusal or disabled analysis withdraws across the property
 * (open details included), and any other answer lifts what it disproves.
 */
export function guestVoicePageSettlement(
  client: QueryClient,
  scope: GuestVoiceReaderScope,
  propertyId: string,
  queryHash: string,
): (page: GuestVoicePageRead) => GuestVoicePageRead {
  const withdrawals = withdrawalsOf(client)
  const key = keyOf({ ...scope, propertyId })
  const started = withdrawals.get(key)?.generation ?? 0
  return (page) => {
    const current = withdrawals.get(key)
    if (current && current.generation !== started) return pageWithin(page, current)
    // Begun after the last withdrawal: the answer decides.
    if (page.status === 'disabled') {
      withdraw(client, scope, propertyId, 'disabled', queryHash)
      return page
    }
    if (current) {
      // Any other answer proves analysis is on; a permitting one, that search is too.
      const search = current.search && !offersSearch(page)
      if (current.disabled || search !== current.search) {
        withdrawals.set(key, { search, disabled: false, generation: current.generation })
        touchGuestVoiceVisits(client)
      }
    }
    if ('inboxSearch' in page && page.inboxSearch === 'denied') {
      withdraw(client, scope, propertyId, 'search', queryHash)
    }
    return page
  }
}

/**
 * A detail answer within its property: one refusing search (by its evidence or at the
 * top level) or saying analysis is disabled withdraws across the property before its
 * agreement with the page is weighed; any detail is then drawn within what the
 * property withdrew. A detail never lifts a withdrawal.
 */
export function settleGuestVoiceDetail(
  client: QueryClient,
  scope: GuestVoiceReaderScope,
  propertyId: string,
  queryHash: string,
  detail: GuestVoiceDetailResult,
): GuestVoiceDetailResult {
  if (detail.status === 'disabled') {
    withdraw(client, scope, propertyId, 'disabled', queryHash)
  } else if (guestVoiceDetailRefusesSearch(detail)) {
    withdraw(client, scope, propertyId, 'search', queryHash)
  }
  return detailWithin(detail, withdrawalsOf(client).get(keyOf({ ...scope, propertyId })))
}

/** A page held outside the cache (the previous range shown while another loads), as now permitted. */
export function guestVoicePageWithin(
  client: QueryClient,
  scope: GuestVoiceReaderScope,
  propertyId: string,
  page: GuestVoicePageRead,
): GuestVoicePageRead {
  return pageWithin(page, registry.get(client)?.get(keyOf({ ...scope, propertyId })))
}

/** Inbox search is withdrawn from the property until a newer page read permits it. */
export function isGuestVoiceSearchWithdrawn(
  client: QueryClient,
  scope: GuestVoiceReaderScope,
  propertyId: string,
): boolean {
  const withdrawal = registry.get(client)?.get(keyOf({ ...scope, propertyId }))
  return withdrawal?.search === true || withdrawal?.disabled === true
}
