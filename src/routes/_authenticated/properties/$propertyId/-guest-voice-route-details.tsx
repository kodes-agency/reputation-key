import { useEffect, useState, type ReactNode } from 'react'
import { useQuery, type QueryKey, type UseQueryResult } from '@tanstack/react-query'
import { useReadRetry } from '#/components/hooks/use-read-retry'
import {
  GUEST_VOICE_CONTRACT,
  type GuestVoiceDetailResult,
  type GuestVoiceDetailTarget,
  type GuestVoicePageRead,
  type GuestVoiceReaderScope,
  type GuestVoiceReadRange,
} from '#/contexts/ai/guest-voice/contracts'
import { detailAgreesWithPage } from '#/contexts/ai/guest-voice/guest-voice-interactive.contracts'
import { detailTargetKey } from '#/contexts/ai/guest-voice/ui/guest-voice-detail-navigation'
import type { GuestVoiceDrawerRead } from '#/contexts/ai/guest-voice/ui/guest-voice-issue-drawer'
import {
  GuestVoiceReadRetired,
  isGuestVoiceOldRelease,
  isGuestVoiceRefusal,
  isTrustedGuestVoiceData,
  useGuestVoiceSearchWithdrawn,
} from '#/contexts/ai/guest-voice/ui/guest-voice-reads'
import { useGuestVoiceDetailNavigation } from '#/contexts/ai/guest-voice/ui/use-guest-voice-detail-navigation'
import type { GuestVoiceReadExtras } from './-guest-voice-page'
import { propertyGuestVoiceDetailQuery } from './-guest-voice-queries'

/**
 * A target for the disabled query while no detail is open; never read. Its dates are
 * empty, so its key is no open target's and nothing read stays observed once closed.
 */
const NO_TARGET: GuestVoiceDetailTarget = { kind: 'topic', topic: 'staff_service' }
/** Cached detail data that fails the guard for its own key: never drawn, read again on retry. */
const UNCHECKED_DETAIL = new Error('Guest Voice detail failed its check')
/** A detail the server could not read (its bounded failure): the drawer's retry. */
const DETAIL_FAILED = new Error('Guest Voice detail could not be read')
/** What the refreshed page can no longer support: settled here, with no second read. */
const VANISHED: GuestVoiceDetailResult = {
  contract: GUEST_VOICE_CONTRACT,
  status: 'not_found',
}

type ConcernTarget = Extract<GuestVoiceDetailTarget, { kind: 'concern' }>

/**
 * The one automatic page repair of an open target, kept across new dates and page
 * reads while the same reader keeps the same target of the same property and range
 * open. Closing it, or opening another target, forgets it.
 */
type Repair = Readonly<{
  identity: string
  used: boolean
  /** The page read the disagreement was found against. */
  readNumber: number
  /** A serious-report group the page listed when the repair began. */
  listed: boolean
}>
const NO_REPAIR: Repair = { identity: '', used: false, readNumber: 0, listed: false }

/** What one detail answer means against the page read it belongs to. */
type Outcome =
  | Readonly<{ kind: 'waiting' }>
  | Readonly<{ kind: 'failed'; error: unknown }>
  | Readonly<{ kind: 'answer'; result: GuestVoiceDetailResult }>
  /** Moved bounds, a vanished target or figures that disagree: refresh the page once. */
  | Readonly<{ kind: 'repair'; settled: GuestVoiceDetailResult | null }>

const WAITING: Outcome = { kind: 'waiting' }

function outcomeOf(
  detail: UseQueryResult<GuestVoiceDetailResult>,
  queryKey: QueryKey,
  page: GuestVoicePageRead,
): Outcome {
  if (detail.status === 'error') {
    // Work a newer page read retired answers nothing; that read's own detail follows.
    return detail.error instanceof GuestVoiceReadRetired
      ? WAITING
      : { kind: 'failed', error: detail.error }
  }
  const result = detail.data
  if (result === undefined) return WAITING
  if (!isTrustedGuestVoiceData(queryKey, result)) {
    return { kind: 'failed', error: UNCHECKED_DETAIL }
  }
  if (result.status === 'failed') return { kind: 'failed', error: DETAIL_FAILED }
  if (result.status === 'refresh_required') return { kind: 'repair', settled: null }
  if (result.status === 'not_found') return { kind: 'repair', settled: result }
  if (result.status === 'ready' && !detailAgreesWithPage(page, result)) {
    return { kind: 'repair', settled: null }
  }
  return { kind: 'answer', result }
}

function listsConcern(page: GuestVoicePageRead, target: ConcernTarget): boolean {
  if (!('seriousConcerns' in page) || page.seriousConcerns === null) return false
  const { items, additionalItems } = page.seriousConcerns
  return [...items, ...additionalItems].some(
    (group) => group.issueId === target.issueId && group.urgentReason === target.reason,
  )
}

/**
 * Whether a page read after a completed repair can still hold the open target, as the
 * server decides it. An issue or topic needs the page to draw patterns (a qualifying
 * year and assessed comments in a known breakdown): the full page, never a year that
 * qualifies while the period is still preparing or has counts only. A serious-report
 * group the page listed before the repair must still be listed; a page that cannot
 * say, or a group it never listed (a bookmark), is the server's to decide.
 */
function stillSupports(
  page: GuestVoicePageRead,
  target: GuestVoiceDetailTarget,
  listed: boolean,
): boolean {
  if (target.kind !== 'concern') return page.status === 'ready'
  if (!listed || !('seriousConcerns' in page) || page.seriousConcerns === null)
    return true
  return listsConcern(page, target)
}

/**
 * The URL-backed detail of the Guest voice page. Each detail read is bound to the
 * accepted page read shown (its number is in the key) and starts only after that read
 * succeeded; the previous body is hidden while the open target is rechecked; a detail
 * whose coverage or shared claim disagrees with the page, whose bounds moved or whose
 * target vanished refreshes the page once per opening of a target, across new dates and
 * reads; after that a page that can no longer hold the target settles it here, and a
 * second disagreement hides the evidence behind a manual retry. A detail refusing Inbox
 * search, or saying analysis is off, withdraws across the property before any of this
 * (`guest-voice-read-withdrawals.ts`). The sheet stays mounted through every state.
 */
export function GuestVoiceRouteDetails({
  scope,
  propertyId,
  range,
  page,
  readNumber,
  pageFetching,
  busy,
  target,
  onTargetChange,
  refreshPage,
  children,
}: Readonly<{
  scope: GuestVoiceReaderScope
  propertyId: string
  range: GuestVoiceReadRange
  /** The accepted page read exactly as read (never its display form), and its number. */
  page: GuestVoicePageRead
  readNumber: number
  /** A page read is in flight: no detail read starts until it is accepted. */
  pageFetching: boolean
  /** The previous range is shown while another is read: no detail. */
  busy: boolean
  target: GuestVoiceDetailTarget | null
  onTargetChange: (
    target: GuestVoiceDetailTarget | null,
    options?: { replace: boolean },
  ) => void
  /** Recheck the page now, joining a read in flight. */
  refreshPage: () => void
  children: (extras: GuestVoiceReadExtras) => ReactNode
}>) {
  const bounds = 'coverage' in page ? page.coverage.selected : null
  // The open target and the dates its detail is read for; none while closed or busy.
  const opened = target !== null && bounds !== null && !busy ? { target, bounds } : null
  const open = opened !== null
  const targetKey = detailTargetKey(target)
  // Who has which target of which property and range open: none while closed.
  const identity =
    target === null
      ? ''
      : JSON.stringify([
          scope.readerId,
          scope.organizationId,
          propertyId,
          range,
          targetKey,
        ])

  const [repairState, setRepair] = useState<Repair>(NO_REPAIR)
  const repair = repairState.identity === identity ? repairState : NO_REPAIR
  const renewRepair = () => setRepair(NO_REPAIR)
  // Only after a completed repair does a newer page settle the target here; before it,
  // a bookmark is the server's to decide.
  const unsupported =
    opened !== null &&
    repair.used &&
    readNumber > repair.readNumber &&
    !stillSupports(page, opened.target, repair.listed)

  const detailQuery = propertyGuestVoiceDetailQuery({
    scope,
    propertyId,
    range,
    readNumber,
    startLocalDate: opened?.bounds.startLocalDate ?? '',
    endLocalDate: opened?.bounds.endLocalDate ?? '',
    target: opened?.target ?? NO_TARGET,
  })
  const detail = useQuery({
    ...detailQuery,
    enabled: open && !pageFetching && !unsupported,
  })
  let outcome: Outcome = WAITING
  if (unsupported) outcome = { kind: 'repair', settled: VANISHED }
  else if (open) outcome = outcomeOf(detail, detailQuery.queryKey, page)

  // The first disagreement of an opened target uses its one automatic repair: the page
  // is read again (below) and this detail waits for that newer read. A repair kept for
  // another target, or one since closed, is forgotten, so reopening starts afresh.
  if (outcome.kind === 'repair' && !repair.used) {
    setRepair({
      identity,
      used: true,
      readNumber,
      listed: target?.kind === 'concern' && listsConcern(page, target),
    })
  } else if (repairState !== NO_REPAIR && repairState.identity !== identity) {
    setRepair(NO_REPAIR)
  }
  const awaitingRepair =
    outcome.kind === 'repair' && (!repair.used || repair.readNumber >= readNumber)
  const repairAt = repair.used ? JSON.stringify([identity, repair.readNumber]) : null
  useEffect(() => {
    if (repairAt !== null) refreshPage()
  }, [repairAt, refreshPage])

  // A target that already showed a body hides it while a newer read is checked.
  const [shownIdentity, setShownIdentity] = useState<string | null>(null)
  if (!open && shownIdentity !== null) setShownIdentity(null)
  else if (open && outcome.kind === 'answer' && shownIdentity !== identity) {
    setShownIdentity(identity)
  }
  const checking =
    awaitingRepair || (outcome.kind === 'waiting' && shownIdentity === identity)

  const navigation = useGuestVoiceDetailNavigation(target, onTargetChange, {
    scope: JSON.stringify([scope.readerId, scope.organizationId, propertyId, range]),
    revalidating: checking,
  })
  const detailRetry = useReadRetry(() => {
    renewRepair()
    void detail.refetch()
  })
  // Re-arming the repair reads the page again (the effect above): one read per press.
  const changedRetry = useReadRetry(renewRepair)
  // Until a page read begun after it permits search again, every view of the property
  // drops it; the cached answers are already stripped, this keeps the views agreeing.
  const searchWithdrawn = useGuestVoiceSearchWithdrawn(scope, propertyId)

  let read: GuestVoiceDrawerRead
  if (outcome.kind === 'failed') {
    read = isGuestVoiceRefusal(outcome.error)
      ? { status: 'access_denied' }
      : {
          status: 'error',
          onRetry: detailRetry.tryAgain,
          retrying: detailRetry.reloading || detail.fetchStatus === 'fetching',
          // An answer from another release: reload guidance, whatever the tab knows.
          reload: isGuestVoiceOldRelease(outcome.error),
        }
  } else if (outcome.kind === 'answer') {
    read = outcome.result
  } else if (checking) {
    read = { status: 'revalidating' }
  } else if (outcome.kind === 'repair') {
    read = outcome.settled ?? {
      status: 'changed',
      onRetry: changedRetry.tryAgain,
      retrying: changedRetry.reloading || pageFetching,
    }
  } else {
    read = { status: 'pending' }
  }

  return children({
    drawer: bounds
      ? {
          target: busy ? null : target,
          onTargetChange: navigation.open,
          navigation,
          read,
        }
      : undefined,
    newerSearchRefusal: searchWithdrawn,
  })
}
