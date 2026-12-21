import { useId } from 'react'
import { Alert, AlertDescription, AlertTitle } from '#/components/ui/alert'
import { Button } from '#/components/ui/button'
import { SectionTitle } from '#/components/ui/section-title'
import type { ScenarioChanges } from '#/contexts/reputation/library/scenario-voice.contracts'
import type { ScenarioState } from '#/shared/reply-library/scenario-settings'
import { ReplyDetailsImpact } from './reply-details-impact'
import type { ScenarioNotice, ScenarioReview } from './reply-scenario-session'

/** Read the server's comparison, then confirm it or go back to editing. */
export function ScenarioReviewStep({
  review,
  changes,
  state,
  applying,
  onConfirm,
  onCancel,
}: Readonly<{
  review: ScenarioReview
  changes: ScenarioChanges
  state: ScenarioState
  applying: boolean
  onConfirm: () => void
  onCancel: () => void
}>) {
  const id = useId()
  const name = review.comparison.facts.propertyName
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-4">
      <SectionTitle level={3} id={id}>
        Review the change for {name}
      </SectionTitle>
      {review.comparison.changed ? null : (
        <p className="text-sm text-muted-foreground">
          The examples look the same, but saving still records these choices.
        </p>
      )}
      <ReplyDetailsImpact
        comparison={review.comparison}
        changes={changes}
        state={state}
      />
      <p className="text-sm text-muted-foreground">
        Saved choices do not change drafts or replies you already have.
      </p>
      <div className="flex flex-wrap justify-end gap-2">
        <Button wrap type="button" variant="ghost" disabled={applying} onClick={onCancel}>
          Back to editing
        </Button>
        <Button
          wrap
          type="button"
          pending={applying}
          pendingLabel="Saving…"
          onClick={onConfirm}
        >
          Save for {name}
        </Button>
      </div>
    </section>
  )
}

const NOTICE_VARIANT = {
  error: 'destructive',
  warning: 'warning',
  info: 'info',
} as const

/** A refused or stale preview. Every unsaved choice is still there to review again. */
export function ScenarioNoticeBanner({
  notice,
  changes,
  state,
}: Readonly<{ notice: ScenarioNotice; changes: ScenarioChanges; state: ScenarioState }>) {
  return (
    <Alert variant={NOTICE_VARIANT[notice.tone]}>
      <AlertTitle wrap>
        {notice.tone === 'warning'
          ? 'Settings changed'
          : notice.tone === 'info'
            ? 'Check the latest settings'
            : 'Nothing was saved'}
      </AlertTitle>
      <AlertDescription>
        <p>{notice.message}</p>
        <p>Your unsaved choices are kept. Preview again to continue.</p>
        {notice.comparison ? (
          <ReplyDetailsImpact
            comparison={notice.comparison}
            changes={changes}
            state={state}
          />
        ) : null}
      </AlertDescription>
    </Alert>
  )
}
