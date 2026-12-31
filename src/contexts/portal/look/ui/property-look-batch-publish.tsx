// The status bar's action on the Property look page (board 9): "Review & publish
// N portals", N being the live portals the look reaches. It opens the batch
// dialog. It is absent when the viewer may not publish or no portal is live,
// and drains queued edits before reading the drafts.
import { useState } from 'react'
import { usePortalDraftAutosave } from '../../editor/ui/portal-draft-autosave-context'
import { Button } from '#/components/ui/button'
import { PropertyLookBatchDialog } from './property-look-batch-dialog'
import type { AffectedPortalRow } from './property-look-rules'
import type { PortalReviewReader, PublishPortalsAction } from './use-property-look-batch'

type Props = Readonly<{
  propertyId: string
  /** The live portals the look reaches. */
  live: readonly AffectedPortalRow[]
  /**
   * How many of them have changes waiting; null when that is not known. At zero
   * there is nothing to publish, so the button steps back (it still opens the
   * review, which says so).
   */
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
  const [isOpen, setIsOpen] = useState(false)
  const [flushing, setFlushing] = useState(false)
  const autosave = usePortalDraftAutosave()
  async function review() {
    setFlushing(true)
    await autosave.flush()
    setFlushing(false)
    if (!autosave.hasUnsaved()) setIsOpen(true)
  }
  if (!canPublish || live.length === 0) return null
  return (
    <>
      <Button
        type="button"
        variant={waiting === 0 ? 'outline' : 'default'}
        pending={flushing}
        pendingLabel="Saving…"
        disabled={needsAttention}
        onClick={() => void review()}
      >
        Review &amp; publish {live.length === 1 ? '1 portal' : `${live.length} portals`}
      </Button>
      {isOpen ? (
        <PropertyLookBatchDialog
          propertyId={propertyId}
          live={live}
          getPortalReview={getPortalReview}
          publishPortals={publishPortals}
          onClose={() => setIsOpen(false)}
        />
      ) : null}
    </>
  )
}
