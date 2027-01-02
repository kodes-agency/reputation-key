// The cards crop the actual, inert guest preview. The brand, photo and
// question are the draft's. No public page is opened to draw a thumbnail.
import { useEffect, useId, useRef, useState } from 'react'
import { RadioGroup, RadioGroupItem } from '#/components/ui/radio-group'
import { Label } from '#/components/ui/label'
import { PreviewGuestPage } from '#/components/features/portal/portal-preview/preview-guest-page'
import { ScaledPage } from '#/components/features/portal/portal-preview/preview-phone'
import {
  PORTAL_LAYOUTS,
  type PortalPresentation,
} from '#/contexts/portal/application/portal-management-contracts'
import { LAYOUT_NAMES } from './presentation-summary'
import type { PropertyLookPreviewData } from './use-property-look-preview'

type Layout = PortalPresentation['layout']
const LAYOUTS = {
  heritage: { detail: 'Property name first', crop: 103 },
  poster: { detail: 'Bold type', crop: 184 },
  studio: { detail: 'Photo led', crop: 196 },
} as const

type Props = Readonly<{
  selected: Layout | null
  question: PortalPresentation['ratingQuestion']
  data: PropertyLookPreviewData
  onChange: (value: Layout) => void
  disabled?: boolean
  showDetails?: boolean
}>

function LayoutThumbnail({
  data,
  layout,
  question,
}: Pick<Props, 'data' | 'question'> & { layout: Layout }) {
  const box = useRef<HTMLDivElement>(null)
  const [scale, setScale] = useState(0)
  useEffect(() => {
    const target = box.current
    if (!target) return
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setScale(entry.contentRect.width / 390)
    })
    observer.observe(target)
    return () => observer.disconnect()
  }, [])
  const { preview, experience, copy, locale } = data
  if (!preview || !experience || !copy.data) return null
  return (
    <div
      ref={box}
      aria-hidden
      inert
      className="pointer-events-none relative aspect-[3/2] overflow-hidden rounded-lg bg-muted"
    >
      {scale > 0 ? (
        <div className="absolute left-0" style={{ top: -LAYOUTS[layout].crop * scale }}>
          <ScaledPage scale={scale}>
            <PreviewGuestPage
              locale={locale}
              hasLanguageChip={false}
              copy={copy.data}
              state={data.initial.state}
              googleReviewAvailable={preview.googleReviewAvailable}
              experience={{
                ...experience,
                presentation: { layout, ratingQuestion: question },
                links: [],
              }}
            />
          </ScaledPage>
        </div>
      ) : null}
    </div>
  )
}

export function GuestLayoutPicker({
  selected,
  question,
  data,
  onChange,
  disabled = false,
  showDetails = false,
}: Props) {
  const prefix = useId()
  return (
    <RadioGroup
      aria-label="Page layout"
      disabled={disabled}
      value={selected ?? ''}
      onValueChange={(next) => {
        const layout = PORTAL_LAYOUTS.find((value) => value === next)
        if (layout) onChange(layout)
      }}
    >
      <div className="grid min-w-0 grid-cols-3 gap-2 sm:gap-3">
        {PORTAL_LAYOUTS.map((layout) => {
          const id = prefix + layout
          const name = LAYOUT_NAMES[layout]
          const { detail } = LAYOUTS[layout]
          return (
            <div
              key={layout}
              className="relative min-w-0 rounded-xl border p-1 has-[[data-state=checked]]:border-primary has-[[data-state=checked]]:ring-1 has-[[data-state=checked]]:ring-primary"
            >
              {data.experience && data.copy.data ? (
                <LayoutThumbnail data={data} layout={layout} question={question} />
              ) : null}
              <div className="flex flex-wrap items-center justify-between gap-1 px-1 py-2 sm:px-2 sm:py-3">
                <Label
                  htmlFor={id}
                  className="cursor-pointer text-xs after:absolute after:inset-0 sm:text-sm"
                >
                  {name}
                </Label>
                <RadioGroupItem value={layout} id={id} />
                {showDetails ? (
                  <span className="w-full text-xs text-pretty text-muted-foreground">
                    {detail}
                  </span>
                ) : null}
              </div>
            </div>
          )
        })}
      </div>
    </RadioGroup>
  )
}
