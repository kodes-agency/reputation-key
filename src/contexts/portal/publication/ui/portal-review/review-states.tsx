// "See every customer view": the guest page at each step (arrival, after each
// rating, done) as small pictures. Choosing one shows it in the phone of the
// guest preview (beside the lists from `lg`, under them on a smaller screen,
// where the phone is brought into view); the pair returns when the manager asks
// for it again.

import { ChevronRight } from 'lucide-react'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '#/components/ui/collapsible'
import { BackButton } from '#/components/ui/back-link'
import { Button } from '#/components/ui/button'
import { PortalPreviewFilmstrip } from '../../../../../components/features/portal/portal-preview/portal-preview-filmstrip'
import {
  previewStateOptions,
  previewGoesToGoogle,
  type PreviewStateId,
} from '../../../../../components/features/portal/portal-preview/portal-preview-states'
import { PreviewGuestPage } from '../../../../../components/features/portal/portal-preview/preview-guest-page'
import { describeStatesSummary } from './portal-review-states'
import type { ReviewPreviewView } from './review-preview'
import type { ReviewPreviewData } from '../../../../../components/features/portal/portal-review/use-review-preview'

type Props = Readonly<{
  data: ReviewPreviewData
  view: ReviewPreviewView
  onViewChange: (view: ReviewPreviewView) => void
  languageCount: number
}>

export function ReviewStates({ data, view, onViewChange, languageCount }: Props) {
  if (data.status !== 'ready') return null
  const { preview, experience, copy, locale } = data
  const direct = previewGoesToGoogle(preview)
  const options = previewStateOptions(preview.privateFeedbackThreshold, direct)
  const active = view.kind === 'state' ? view.id : null
  return (
    <Collapsible>
      <CollapsibleTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          className="group h-auto w-full justify-start gap-3 px-1 py-3 text-left font-normal"
        >
          <ChevronRight
            aria-hidden="true"
            className="shrink-0 text-muted-foreground transition-transform group-data-[state=open]:rotate-90"
          />
          <span className="font-medium">See every customer view</span>
          <span className="min-w-0 whitespace-normal text-xs text-muted-foreground">
            {describeStatesSummary(languageCount, direct)}
          </span>
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <PortalPreviewFilmstrip
          options={options}
          layout="row"
          active={active}
          onSelect={(id: PreviewStateId) => onViewChange({ kind: 'state', id })}
          renderPage={(state) => (
            <PreviewGuestPage
              experience={experience}
              copy={copy}
              locale={locale}
              hasLanguageChip={preview.locales.length > 1}
              state={state}
              googleReviewAvailable={preview.googleReviewAvailable}
            />
          )}
        />
        {view.kind === 'pair' || direct ? null : (
          <BackButton
            label="Back to the 1★ and 5★ pair"
            onClick={() => onViewChange({ kind: 'pair' })}
          />
        )}
      </CollapsibleContent>
    </Collapsible>
  )
}
