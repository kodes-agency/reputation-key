// What the pane says when it has no page to draw. Pure, so the wording is
// pinned by a test and not by JSX.
import type {
  PortalPreviewLinkState,
  PortalPreviewUnavailableReason,
} from '#/contexts/portal/application/portal-management-contracts'
import { LINK_APPROVAL_NAMES } from '#/contexts/portal/editor/ui/link-tree/linktree-approval-names'

export type PreviewUnavailableNote = Readonly<{ title: string; body: string }>

/** What a published page can be unavailable for: the live one, or a version chosen in the History. */
export type PublishedPreviewSource = 'live' | 'version'

export function describeUnavailable(
  reason: PortalPreviewUnavailableReason,
  source: PublishedPreviewSource = 'live',
): PreviewUnavailableNote {
  if (source === 'version') return describeUnavailableVersion(reason)
  switch (reason) {
    case 'private_wording':
      return {
        title: 'Preview hidden to protect staff privacy',
        body: 'Remove the staff name from the customer wording to see the saved draft.',
      }
    case 'not_published':
      return {
        title: 'Nothing is live yet',
        body: 'Publish this portal to compare the live page with your draft.',
      }
    case 'earlier_design':
      return {
        title: 'The live page uses the earlier design',
        body: 'It was published before the new design, and this preview does not draw it. The draft preview shows the new design, which is what publishing writes now.',
      }
    case 'incomplete':
      return {
        title: 'The live page can’t be shown here',
        body: 'The live version is missing something this preview needs. The draft preview still works.',
      }
  }
}

function describeUnavailableVersion(
  reason: PortalPreviewUnavailableReason,
): PreviewUnavailableNote {
  // A version that exists is never "not published"; the read refuses one that does not.
  if (reason === 'earlier_design') {
    return {
      title: 'This version uses the earlier design',
      body: 'It was published before the new design, and this preview does not draw it. What it lists is shown with it.',
    }
  }
  return {
    title: 'This version can’t be drawn here',
    body: 'It is missing something this preview needs. What it lists is shown with it.',
  }
}

/** The line shown while "Try the page" is on. */
export const TRY_AS_GUEST_NOTICE =
  'Trying as a customer. Nothing is saved or counted, and links don’t open.'

/**
 * What a tile with no approved address says in place of its line. A request
 * awaiting an admin takes the link list's own name for it. The draft cannot tell
 * a disabled, quarantined or unreviewed address apart, so the other note says
 * only what guests see, as the list's hidden line starts.
 */
export const TILE_PLACEHOLDER_NOTE: Readonly<
  Record<Exclude<PortalPreviewLinkState, 'ready'>, string>
> = {
  awaiting_approval: LINK_APPROVAL_NAMES.pending,
  not_approved: 'Hidden from customers',
}

/** Said under the caption when the language has no guest wording yet. */
export function packFallbackNotice(languageName: string): string {
  return `The customer wording for ${languageName} isn’t ready yet, so the page’s fixed text is shown in English. This language can’t be published in the new design until it is.`
}
