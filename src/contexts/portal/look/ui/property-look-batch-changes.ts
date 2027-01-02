// What a portal's review lists as waiting, sorted into what this page did and
// what it did not. The row separates the edits publishing carries from links
// without approved addresses, which the new version leaves out.
import type { PortalReview } from '#/contexts/portal/application/portal-management-contracts'

type Change = PortalReview['changes'][number]

export type ChangeMix = Readonly<{
  /** Saved edits to the property look, including layout and question. */
  look: number
  /** Other edits that will be published, excluding omitted links. */
  other: number
  /** The review's safe wording about links left out of this version. */
  omissionWarning?: string
  /** A relink changes the published destination without adding a draft edit. */
  googleDestinationMoved?: true
  /** Publishing replaces the earlier guest page, which cannot be restored. */
  leavesEarlierDesign?: true
  /** The draft differs in ways the review cannot name, so there is more than the list shows. */
  hasUnlisted: boolean
}>

/** The profile also holds the display name. An unrecorded change to it
 * might come from Settings, so it needs an explicit tick. */
function isLookChange(change: Change): boolean {
  return change.type === 'edit' && change.propertyWide && change.subject.area === 'look'
}

/** An edit someone saved to the draft: not a reason the review adds ("the live page is the earlier design"). */
function isDraftEdit(change: Change): boolean {
  return (change.type === 'edit' && !change.omitted) || change.type === 'unrecorded'
}

// The ledger can include omitted edits even when guest links are turned off.
// Only the review check calls for a warning.
export function changeMixOf(
  changes: readonly Change[],
  omissionWarning?: string,
): ChangeMix {
  const edits = changes.filter(isDraftEdit)
  const look = edits.filter(isLookChange).length
  return {
    look,
    other: edits.length - look,
    ...(omissionWarning ? { omissionWarning } : {}),
    ...(changes.some((change) => change.type === 'google_destination_moved')
      ? { googleDestinationMoved: true as const }
      : {}),
    ...(changes.some((change) => change.type === 'earlier_design')
      ? { leavesEarlierDesign: true as const }
      : {}),
    hasUnlisted: changes.some((change) => change.type === 'unlisted'),
  }
}

/** A publication would carry more than this page's look edits. */
export function hasOtherEdits(mix: ChangeMix): boolean {
  return (
    mix.leavesEarlierDesign === true ||
    mix.googleDestinationMoved === true ||
    mix.other > 0 ||
    mix.hasUnlisted
  )
}

const editsOf = (count: number) =>
  count === 1 ? '1 other draft edit' : `${count} other draft edits`

/**
 * The other draft edits a publish would carry, as a noun phrase ("2 other draft
 * edits", "at least 2 other draft edits", "other draft edits"); null when there
 * are none. `mayBeMore` is the review's own "this list may be incomplete".
 */
function otherDraftEdits(mix: ChangeMix, mayBeMore: boolean): string | null {
  if (mix.other > 0) {
    return mix.hasUnlisted || mayBeMore
      ? `at least ${editsOf(mix.other)}`
      : editsOf(mix.other)
  }
  return mix.hasUnlisted ? 'other draft edits' : null
}

export function describeOthers(mix: ChangeMix, mayBeMore: boolean): string | null {
  const edits = otherDraftEdits(mix, mayBeMore)
  if (!mix.googleDestinationMoved) return edits
  const link = 'a changed Google review link'
  if (edits !== null) return `${link} and ${edits}`
  return mayBeMore ? `${link} and possibly other edits` : link
}

/** The part of a ready row after the version: what the publish carries beyond the look. */
export function describeMix(mix: ChangeMix, mayBeMore: boolean): string | null {
  const others = describeOthers(mix, mayBeMore)
  if (mix.leavesEarlierDesign) {
    const move =
      'Publishing moves customers to the new page design. You cannot restore the earlier design.'
    if (others !== null) return `${move} It also publishes ${others}.`
    return mayBeMore ? `${move} It may also publish other edits.` : move
  }
  if (others !== null) return `also publishes ${others}`
  if (mix.look === 0 || (mix.omissionWarning && !mayBeMore)) return null
  return mayBeMore ? 'the look, and possibly other edits' : 'the look only'
}
