// How the shared Guest Voice reader tells its failures apart. A refusal of the
// reader's access (401/403, or a session whose Organization changed) clears the
// property in both views; the route draws it without any Guest Voice data. An answer
// from another release clears the property's private entries, stops the schedule and
// asks for a reload whether or not the tab knows its own release: the server's
// stale-client refusal, an older server's strict input schema refusing the contract
// marker, and a success without the marker or in a shape this tab does not know.
// Anything else is a failure the page shows with a retry.
import { httpStatus } from '#/shared/security/expected-refusal'
import { isStaleClientError, STALE_CLIENT_CODE } from '#/shared/stale-tab/release-skew'
import { staleTab } from '#/shared/stale-tab/stale-tab'

/** The input field an older server's strict schema does not know. */
const CONTRACT_FIELD = 'contract'
/** How many opening brackets of an error's text are tried for its issue list. */
const LIST_ATTEMPTS = 4

/** A late answer of work retired by a refusal, a reader change or a newer page read. */
export class GuestVoiceReadRetired extends Error {
  override name = 'GuestVoiceReadRetired'
}

/**
 * The session's Organization changed under the open page (another tab chose another,
 * or the membership went): the reader's scope is gone, like a refusal.
 */
const SESSION_CHANGES: ReadonlySet<unknown> = new Set([
  'no_active_org',
  'organization_membership_conflict',
])

/** The session changed its Organization: `no_active_org` or a membership conflict. */
export function isGuestVoiceSessionChange(error: unknown): boolean {
  return SESSION_CHANGES.has((error as { code?: unknown } | null | undefined)?.code)
}

/**
 * A refusal of the reader (401), of what they asked for (403), or a session whose
 * Organization changed: clears the property in both views and stops its timers.
 */
export function isGuestVoiceRefusal(error: unknown): boolean {
  const status = httpStatus(error)
  return status === 401 || status === 403 || isGuestVoiceSessionChange(error)
}

function textOf(value: unknown): string | null {
  if (typeof value === 'string') return value
  const message = (value as { message?: unknown } | null | undefined)?.message
  return typeof message === 'string' ? message : null
}

/** The issue list an error carries, or prints: an older Start sends a ZodError's text. */
function issueListOf(value: unknown): readonly unknown[] | null {
  const issues = (value as { issues?: unknown } | null | undefined)?.issues
  if (Array.isArray(issues)) return issues
  const text = textOf(value)
  if (text === null) return null
  const end = text.lastIndexOf(']')
  let start = text.indexOf('[')
  for (
    let attempt = 0;
    attempt < LIST_ATTEMPTS && start !== -1 && start < end;
    attempt++
  ) {
    try {
      const parsed: unknown = JSON.parse(text.slice(start, end + 1))
      if (Array.isArray(parsed)) return parsed
    } catch {
      // A bracket of the prose around the list (`Error [ZodError]: [...]`): the next one.
    }
    start = text.indexOf('[', start + 1)
  }
  return null
}

/** `unrecognized_keys` naming the marker at the root of the input: nothing else. */
function refusesMarker(issue: unknown): boolean {
  if (typeof issue !== 'object' || issue === null) return false
  const { code, keys, path } = issue as { code?: unknown; keys?: unknown; path?: unknown }
  return (
    code === 'unrecognized_keys' &&
    Array.isArray(keys) &&
    keys.includes(CONTRACT_FIELD) &&
    (path === undefined || (Array.isArray(path) && path.length === 0))
  )
}

/**
 * An older server's strict input schema refused the contract marker: proof that the
 * server predates this tab's code. Any other validation failure is not.
 */
export function refusesGuestVoiceContract(error: unknown): boolean {
  const cause = (error as { cause?: unknown } | null | undefined)?.cause
  return [error, cause].some((value) => issueListOf(value)?.some(refusesMarker) === true)
}

/** An answer from another release: reload guidance, whatever the tab knows of its own release. */
export function isGuestVoiceOldRelease(error: unknown): boolean {
  return isStaleClientError(error) || refusesGuestVoiceContract(error)
}

/**
 * An answer this tab cannot use (unmarked, malformed, for another request, or an older
 * server refusing the marker): the tab's stale-read handling runs, and the error reads
 * as the stale-client refusal.
 */
export function incompatibleGuestVoiceAnswer(): Error {
  staleTab.readRefused()
  return Object.assign(
    new Error('Guest Voice answered in a shape this tab does not know'),
    { code: STALE_CLIENT_CODE, status: 409 },
  )
}

/**
 * What a failed request leaves on its query: an older server refusing the marker
 * becomes the stale-client refusal (telling the tab, which the release check cannot);
 * a refusal of access, a stale-client refusal and every other failure stay as they are.
 */
export function guestVoiceRequestError(error: unknown): unknown {
  if (isGuestVoiceRefusal(error) || isStaleClientError(error)) return error
  return refusesGuestVoiceContract(error) ? incompatibleGuestVoiceAnswer() : error
}
