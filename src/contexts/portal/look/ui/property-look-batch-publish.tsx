// The status bar's action on the Property look page (board 9): "Review & publish
// N portals", N being the live portals the look reaches that have changes
// waiting. It opens the batch dialog on those. It is absent when the viewer may
// not publish or nothing is waiting, and drains queued edits before it reads
// which portals wait and their drafts.
import { useEffect, useRef, useState } from 'react'
import { usePortalDraftAutosave } from '../../editor/ui/portal-draft-autosave-context'
import { Button } from '#/components/ui/button'
import { PropertyLookBatchDialog } from './property-look-batch-dialog'
import type { AffectedPortalRow } from './property-look-rules'
import type { PortalReviewReader, PublishPortalsAction } from './use-property-look-batch'

type Props = Readonly<{
  propertyId: string
  /** The live portals the look reaches. */
  live: readonly AffectedPortalRow[]
  /** How many of them have changes waiting; null when that is not known. */
  waiting: number | null
  /** The viewer holds `portal.update` and Portals writes are switched on. */
  canPublish: boolean
  /** Resolve invalid or refused edits before opening a review. */
  needsAttention: boolean
  getPortalReview: PortalReviewReader
  publishPortals: PublishPortalsAction
}>

export function PropertyLookBatchPublish({
  propertyId,
  live,
  waiting,
  canPublish,
  needsAttention,
  getPortalReview,
  publishPortals,
}: Props) {
  const targets =
    waiting === null ? live : live.filter((row) => (row.pendingChangeCount ?? 0) > 0)
  // Held while the dialog is open: publishing empties `targets`, and what
  // happened to each portal has to stay on screen.
  const [reviewing, setReviewing] = useState<readonly AffectedPortalRow[] | null>(null)
  // The save a click performs can add portals, so the review opens on the rows of
  // the render after it, not on those of the click.
  const latestTargets = useRef(targets)
  useEffect(() => {
    latestTargets.current = targets
  })
  const [flushing, setFlushing] = useState(false)
  const autosave = usePortalDraftAutosave()
  async function review() {
    setFlushing(true)
    await autosave.flush()
    // The save has read the rows again, but Query hands them to the page in a task
    // after the one that ends the save: without this turn the counts are the old ones.
    await new Promise((resolve) => setTimeout(resolve))
    setFlushing(false)
    const waitingNow = latestTargets.current
    if (!autosave.hasUnsaved() && waitingNow.length > 0) setReviewing(waitingNow)
  }
  if (!canPublish || (reviewing === null && targets.length === 0)) return null
  const count = targets.length === 1 ? '1 portal' : `${targets.length} portals`
  return (
    <>
      {targets.length === 0 ? null : (
        <Button
          type="button"
          pending={flushing}
          pendingLabel="Saving…"
          disabled={needsAttention}
          onClick={() => void review()}
        >
          {waiting === null ? 'Review & publish' : `Review & publish ${count}`}
        </Button>
      )}
      {reviewing === null ? null : (
        <PropertyLookBatchDialog
          propertyId={propertyId}
          live={reviewing}
          getPortalReview={getPortalReview}
          publishPortals={publishPortals}
          onClose={() => setReviewing(null)}
        />
      )}
    </>
  )
}
