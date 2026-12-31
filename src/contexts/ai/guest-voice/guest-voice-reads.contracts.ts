// The shared Guest Voice reader's pure rules: which cached entries may be reused and
// when the next page read is due. No React, no query client and no server function:
// the router loads this module lazily to check snapshots around (de)hydration, and
// the refresh load benchmark replays the schedule without a browser.
import { GUEST_VOICE_RANGES } from '#/shared/dashboard/dashboard-range'
import {
  GUEST_VOICE_CONTRACT,
  isGuestVoiceQueryKey,
  type GuestVoicePageRead,
  type GuestVoiceReadRange,
} from './contracts'
import {
  checkGuestVoiceQueryEntry,
  guestVoiceSchedule,
} from './guest-voice-interactive.contracts'

/**
 * A cached page read: the validated answer and the number of the accepted read that
 * brought it. The number travels with the answer through server rendering, so every
 * accepted read is told apart even when its values equal the previous one.
 */
export type GuestVoicePageEntry = Readonly<{
  readNumber: number
  page: GuestVoicePageRead
}>

/** Where a current Guest Voice key points. Legacy and unknown keys have no parts. */
export type GuestVoiceKeyParts = Readonly<{
  kind: 'page' | 'detail'
  propertyId: string
  readerId: string
  organizationId: string
  range: GuestVoiceReadRange
  /** The accepted page read a detail belongs to; null for a page. */
  readNumber: number | null
}>

/** Waits after the first four reads of a visit: rechecks at 10, 20, 40 and 70 seconds. */
const GUEST_VOICE_FIRST_READ_DELAYS_MILLIS = [10_000, 10_000, 20_000, 30_000] as const
/** Then once a minute while the selected period still has work. */
const GUEST_VOICE_POLL_MILLIS = 60_000

const PAGE_KEY_LENGTH = 8
const DETAIL_KEY_LENGTH = 12
const READ_RANGES: ReadonlySet<unknown> = new Set(
  GUEST_VOICE_RANGES.filter((range) => range !== 'all'),
)
const ENTRY_FIELDS = ['page', 'readNumber']

function isId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

/** A read number: a positive safe integer. */
export function isGuestVoiceReadNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}

/** The parts of a current page or detail key, or null for anything else. */
export function guestVoiceKeyParts(
  queryKey: readonly unknown[],
): GuestVoiceKeyParts | null {
  if (!isGuestVoiceQueryKey(queryKey) || queryKey[3] !== GUEST_VOICE_CONTRACT) return null
  const [, , propertyId, , readerId, organizationId, range, kind] = queryKey
  if (!isId(propertyId) || !isId(readerId) || !isId(organizationId)) return null
  if (!READ_RANGES.has(range)) return null
  const scope = {
    propertyId,
    readerId,
    organizationId,
    range: range as GuestVoiceReadRange,
  }
  if (
    kind === 'page' &&
    (queryKey.length === PAGE_KEY_LENGTH ||
      (queryKey.length === PAGE_KEY_LENGTH + 1 &&
        range !== 'auto' &&
        isPlainRecord(queryKey[PAGE_KEY_LENGTH])))
  ) {
    return { ...scope, kind, readNumber: null }
  }
  if (kind === 'detail' && queryKey.length === DETAIL_KEY_LENGTH) {
    const readNumber = queryKey[8]
    return isGuestVoiceReadNumber(readNumber) ? { ...scope, kind, readNumber } : null
  }
  return null
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const prototype: unknown = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function isEntryShape(data: unknown): data is { readNumber: number; page: unknown } {
  if (!isPlainRecord(data)) return false
  const fields = Object.keys(data).sort()
  return (
    fields.length === ENTRY_FIELDS.length &&
    fields.every((field, index) => field === ENTRY_FIELDS[index]) &&
    isGuestVoiceReadNumber(data.readNumber)
  )
}

/**
 * Whether cached data may answer its key: a current page key holding exactly
 * `{ readNumber, page }` with a page valid for that key, or a current detail key
 * holding a detail valid for it. Legacy, unversioned or unknown Guest Voice keys,
 * other shapes and extra fields at any depth are refused. Never throws.
 */
export function isGuestVoiceCacheEntry(
  queryKey: readonly unknown[],
  data: unknown,
): boolean {
  try {
    const parts = guestVoiceKeyParts(queryKey)
    if (!parts) return false
    if (parts.kind === 'detail') return checkGuestVoiceQueryEntry(queryKey, data).ok
    return isEntryShape(data) && checkGuestVoiceQueryEntry(queryKey, data.page).ok
  } catch {
    return false
  }
}

/** A read still starting (a missing head): its four rechecks, then a manual retry. */
export function isGuestVoiceStarting(page: GuestVoicePageRead): boolean {
  return guestVoiceSchedule(page) === 'starting'
}

/**
 * The approved periodic schedule, decided from one successful, validated page read.
 * `completedReads` counts this visit's successful page reads including this one.
 * Returns the wait before the next read, or null to stop the timer: 10, 10, 20 and
 * 30 seconds after the first four reads, then a minute while the selected period has
 * work; a read still starting gets those four rechecks only; anything else stops.
 */
export function nextGuestVoiceReadDelayMillis(
  page: GuestVoicePageRead,
  completedReads: number,
): number | null {
  if (!Number.isSafeInteger(completedReads) || completedReads < 1) return null
  const schedule = guestVoiceSchedule(page)
  if (schedule === 'stop') return null
  const early: number | undefined =
    GUEST_VOICE_FIRST_READ_DELAYS_MILLIS[completedReads - 1]
  if (early !== undefined) return early
  return schedule === 'poll' ? GUEST_VOICE_POLL_MILLIS : null
}
