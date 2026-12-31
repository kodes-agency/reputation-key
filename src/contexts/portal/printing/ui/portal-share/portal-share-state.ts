// Every branch behind the Share tab lives here so the components stay flat
// descriptions of what is on screen: which blocks show, what the code block says
// about when it was made, and what the screen reader is told.
import type { PortalTokenStatus } from '#/contexts/portal/application/portal-management-contracts'
import type {
  IssuedPortalLink,
  PortalShareMutations,
  PortalShareProps,
} from './portal-share-types'
import { formatDate } from '#/shared/format/format'
import { describeGraceCutoff } from './portal-share-guidance'

export type PortalShareView = Readonly<{
  showRevokedNotice: boolean
  /** No code yet (or every code was stopped): offer to make one. */
  showIssueForm: boolean
  /** A code exists: the code block is on screen. */
  showCode: boolean
  /** The address is in memory (after a code was made or replaced, or fetched again). */
  showAddress: boolean
  /**
   * The public-address row is on screen: the address is in memory, or the
   * manager can fetch it. Without a keyring it is absent after a reload.
   */
  showAddressRow: boolean
  /**
   * The address was sealed when the code was made and the keyring still holds
   * its key, so a manager can have it again (ADR 0064).
   */
  canDownloadAgain: boolean
  /**
   * "Save this address now": only for an address that cannot be fetched again.
   * With a keyring there is nothing to lose by leaving.
   */
  showSaveWarning: boolean
  /** Replace and stop. */
  showActions: boolean
  /** `Jan 4, 2026`, the day the live code was made; null when unknown. */
  madeLabel: string | null
  /**
   * Who made the live code, by display name; null when unknown, and for a code
   * made in this session until `tokenStatus` has caught up with it.
   */
  madeBy: string | null
  /**
   * When the code before this one stops, in the property's time
   * ("Nov 7, 2026, 5:23 PM Sofia time, in 30 days"); null when none is working.
   */
  graceLabel: string | null
  /**
   * Under the code, when its picture and addresses are not on screen: that it
   * can be downloaded again, or for a manager that they are shown only when a
   * code is made or replaced. Null for someone who can only look, who is told
   * whom to ask instead.
   */
  addressNote: string | null
}>

type ViewInput = Readonly<{
  canManage: boolean
  revoked: boolean
  publicUrl: string | null
  tokenStatus: PortalTokenStatus
  /** The in-memory address was fetched again, not made in this session. */
  addressRevealed?: boolean
  /** From the issue or replace result; overrides the stale `tokenStatus` value. */
  addressRecoverable?: boolean
  /**
   * The version of the code made in this session (from the issue or replace
   * result). `tokenStatus` describes it once its own version reaches this one;
   * until then it still describes the code that was replaced.
   */
  issuedVersion?: number | null
  /** The clock; injectable so "made today" is testable. */
  now?: Date
  /** The property's IANA zone, for the old code's cutoff; UTC without it. */
  timeZone?: string
}>

/**
 * The address for websites, emails and booking messages: the server's `direct`
 * address, the long one with no marker. The QR address counts a visit as a scan,
 * so showing it here would count every website click as a QR scan; a short print
 * address has no marker to strip, so it cannot be turned into this one at all.
 */
export function directAddressOf(
  link: Readonly<{ publicUrls: { direct: string } }> | null,
): string | null {
  return link?.publicUrls.direct ?? null
}

export type HeldPortalLink = IssuedPortalLink & Readonly<{ confirmed?: true }>
export type PortalCodeStatus = Pick<PortalTokenStatus, 'version' | 'hasActiveToken'> &
  Readonly<{ portalRevision?: number }>

// The portal revision advances on issue, replace and stop. A fresh read can
// already show a stop without ever having observed the issued version.
export function currentIssuedLink(
  link: HeldPortalLink | null,
  status: PortalCodeStatus,
  revoked: boolean,
): HeldPortalLink | null {
  if (!link || revoked) return null
  const caughtUp =
    status.portalRevision !== undefined &&
    link.portalRevision !== undefined &&
    status.portalRevision >= link.portalRevision
  if (!status.hasActiveToken && (link.revealed || link.confirmed || caughtUp)) return null
  if (
    status.version !== null &&
    link.version !== undefined &&
    status.version > link.version
  )
    return null
  // Only older servers omit the revision. In that case remember seeing the
  // code before treating an empty read as a stop.
  if (
    link.portalRevision === undefined &&
    !link.confirmed &&
    status.hasActiveToken &&
    status.version === link.version
  )
    return { ...link, confirmed: true }
  return link
}

/** Issue and stop take effect before the detail refresh, even if it fails. */
export function hasActivePortalCode(
  token: PortalCodeStatus,
  revoked: boolean,
  held: boolean,
): boolean {
  return !revoked && (held || token.hasActiveToken)
}

export function derivePortalShareView(input: ViewInput): PortalShareView {
  const {
    canManage,
    revoked,
    publicUrl,
    tokenStatus,
    addressRevealed = false,
    addressRecoverable = tokenStatus.addressRecoverable,
    issuedVersion = null,
    now = new Date(),
    timeZone,
  } = input

  const hasActiveToken = hasActivePortalCode(tokenStatus, revoked, publicUrl !== null)
  const canDownloadAgain = canManage && hasActiveToken && addressRecoverable
  // A code made here is newer than what `tokenStatus` last saw, until its
  // refetch reaches the version that was made.
  const tokenStatusCaughtUp =
    issuedVersion !== null &&
    tokenStatus.version !== null &&
    tokenStatus.version >= issuedVersion
  const madeInThisSession =
    !revoked && publicUrl !== null && !addressRevealed && !tokenStatusCaughtUp
  const showAddress = hasActiveToken && publicUrl !== null

  return {
    showRevokedNotice: revoked && publicUrl === null,
    showIssueForm: canManage && !hasActiveToken,
    showCode: hasActiveToken,
    showAddress,
    showAddressRow: hasActiveToken && (publicUrl !== null || canDownloadAgain),
    canDownloadAgain,
    showSaveWarning: hasActiveToken && publicUrl !== null && !addressRecoverable,
    showActions: canManage && hasActiveToken,
    // While tokenStatus still describes the code that was replaced, the day is
    // today and the maker is not known to it; an address fetched again belongs
    // to the code tokenStatus describes.
    madeLabel: madeInThisSession
      ? formatDate(now.toISOString())
      : formatDate(tokenStatus.issuedAt),
    madeBy: madeInThisSession || revoked ? null : tokenStatus.madeBy,
    graceLabel: describeGraceCutoff(tokenStatus.graceExpiresAt, now, timeZone),
    addressNote: describeAddressNote({ showAddress, canDownloadAgain, canManage }),
  }
}

function describeAddressNote(
  input: Readonly<{
    showAddress: boolean
    canDownloadAgain: boolean
    canManage: boolean
  }>,
): string | null {
  if (input.showAddress || !input.canManage) return null
  return input.canDownloadAgain
    ? 'Download the code again whenever you need it. Each download is recorded in History.'
    : 'The QR image and the addresses are shown only when a code is made or replaced.'
}

/** "Made Mar 12, 2026 by Georgi Ivanov"; the date alone when nobody can be named. */
export function describeMadeCode(
  madeLabel: string | null,
  madeBy: string | null,
): string | null {
  if (madeLabel === null) return null
  return madeBy === null ? `Made ${madeLabel}` : `Made ${madeLabel} by ${madeBy}`
}

export type MutationState = Readonly<{
  /** First error across the four mutations; `Action.error` is `unknown`. */
  error: unknown
  isPending: boolean
}>

export function resolveMutationState(mutations: PortalShareMutations): MutationState {
  const { issueMutation, rotateMutation, revokeMutation, revealMutation } = mutations
  return {
    error:
      issueMutation.error ??
      rotateMutation.error ??
      revokeMutation.error ??
      revealMutation.error,
    isPending:
      issueMutation.isPending ||
      rotateMutation.isPending ||
      revokeMutation.isPending ||
      revealMutation.isPending,
  }
}

/** Narration for the polite live region; empty string keeps it silent. */
export function liveStatusMessage(isPending: boolean, copied: boolean): string {
  if (isPending) return 'Updating the portal code'
  return copied ? 'Address copied' : ''
}

/** The scan-goal readiness notice shows while a code exists but cannot yet qualify. */
export function showScanGoalReadiness(
  props: Pick<PortalShareProps, 'revoked' | 'tokenStatus'>,
  publicUrl: string | null,
): boolean {
  return (
    !props.revoked &&
    publicUrl === null &&
    props.tokenStatus.hasActiveToken &&
    !props.tokenStatus.qualifiedScanReady
  )
}

/** Share view derived straight from the tab's props and the held address. */
export function derivePortalShareViewFromProps(
  props: PortalShareProps,
  canManage: boolean,
  publicUrl: string | null,
  now?: Date,
): PortalShareView {
  return derivePortalShareView({
    now,
    canManage,
    revoked: props.revoked,
    publicUrl,
    tokenStatus: props.tokenStatus,
    addressRevealed: props.issuedLink?.revealed ?? false,
    addressRecoverable: props.issuedLink?.addressRecoverable,
    issuedVersion: props.issuedLink?.version ?? null,
    timeZone: props.timeZone,
  })
}
