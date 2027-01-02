// Colours (board 09): the accent, the background tint and what a guest will be
// able to read. The readout is the guest page's own arithmetic, so what reads
// as easy here is readable there. An accent the page cannot show on its field is
// flagged, not refused: guests see it as light text, and the default palette
// every Property starts with is such an accent. Only a background that light
// text cannot be read on holds the save back.
import { Check, TriangleAlert } from 'lucide-react'
import { SegmentedControl } from '#/components/ui/segmented-control'
import { PropertyLookColourField } from './property-look-colour-field'
import { PropertyLookSection } from './property-look-section'
import {
  customFieldOf,
  readoutOf,
  readoutProblems,
  type LookDraft,
} from './property-look-rules'

/** The part of a look the colour controls edit; a portal's own colours are exactly this. */
export type ColoursDraft = Pick<LookDraft, 'accent' | 'backgroundMode' | 'field'>

type FieldsProps = Readonly<{
  draft: ColoursDraft
  onChange: (patch: Partial<ColoursDraft>) => void
  disabled: boolean
  /**
   * Starts the DOM ids of the readout and the background label, so two looks
   * on one page (the Property's and a portal's) never share one.
   */
  idPrefix?: string
}>

type Props = Readonly<{
  draft: LookDraft
  onChange: (patch: Partial<LookDraft>) => void
  disabled: boolean
}>

const MODE_OPTIONS = [
  { value: 'auto', label: 'Automatic' },
  { value: 'manual', label: 'Custom' },
] as const

const PROPERTY_ID_PREFIX = 'property-look'

/** `lines` is null for a stored colour that cannot be read. */
function ReadabilityList({
  id,
  lines,
}: Readonly<{ id: string; lines: readonly string[] | null }>) {
  return (
    <ul id={id} aria-label="Readability" className="space-y-1 text-sm">
      {lines === null ? (
        <li className="text-muted-foreground">Enter a color to check it.</li>
      ) : lines.length === 0 ? (
        <li className="flex items-center gap-2">
          <Check className="size-4 shrink-0 text-positive" aria-hidden />
          <span>Easy to read on your pages.</span>
        </li>
      ) : (
        lines.map((line) => (
          <li key={line} className="flex items-center gap-2 text-negative">
            <TriangleAlert className="size-4 shrink-0" aria-hidden />
            <span>{line}</span>
          </li>
        ))
      )}
    </ul>
  )
}

/** The accent, the background tint and what a guest can read: the controls, without the section around them. */
export function PropertyLookColoursFields({
  draft,
  onChange,
  disabled,
  idPrefix = PROPERTY_ID_PREFIX,
}: FieldsProps) {
  // The rules read a whole look; the wordmark is not theirs to look at here.
  const look: LookDraft = { ...draft, wordmark: '' }
  const readout = readoutOf(look)
  const problems = readout === null ? null : readoutProblems(readout)
  const isManual = draft.backgroundMode === 'manual'
  const readoutId = `${idPrefix}-readout`
  const labelId = `${idPrefix}-background-label`
  const warningId = `${idPrefix}-accent-warning`
  const accentWarning = problems?.accent ?? null
  // With the accent the only fault, its warning says it all and no list is drawn.
  const hasList = !(accentWarning !== null && problems?.lines.length === 0)
  const listId = hasList ? readoutId : undefined
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <PropertyLookColourField
            label="Accent"
            value={draft.accent}
            onCommit={(accent) => onChange({ accent })}
            disabled={disabled}
            describedBy={
              [accentWarning === null ? null : warningId, listId]
                .filter(Boolean)
                .join(' ') || undefined
            }
          />
          {accentWarning === null ? (
            <p className="text-sm text-muted-foreground">Button, stars and highlights</p>
          ) : null}
        </div>
        {/* After its field on a phone; across both columns, under them, where there are two. */}
        {accentWarning === null ? null : (
          <p id={warningId} className="flex gap-2 text-sm sm:order-last sm:col-span-2">
            <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden />
            <span>{accentWarning}</span>
          </p>
        )}
        <div className="space-y-1.5">
          <span id={labelId} className="block text-sm font-medium">
            Background tint
          </span>
          <SegmentedControl
            aria-labelledby={labelId}
            value={draft.backgroundMode}
            onValueChange={(mode) =>
              onChange(
                mode === 'manual'
                  ? { backgroundMode: 'manual', field: customFieldOf(look) }
                  : { backgroundMode: 'auto' },
              )
            }
            options={MODE_OPTIONS}
            disabled={disabled}
          />
          {isManual ? (
            <PropertyLookColourField
              label="Background colour"
              value={draft.field}
              onCommit={(field) => onChange({ field })}
              disabled={disabled}
              invalid={readout !== null && !readout.smallText.isReadable}
              describedBy={listId}
            />
          ) : (
            <p className="text-sm text-muted-foreground">Taken from the accent</p>
          )}
        </div>
      </div>
      {hasList ? (
        <ReadabilityList id={readoutId} lines={problems?.lines ?? null} />
      ) : null}
    </>
  )
}

export function PropertyLookColoursSection({ draft, onChange, disabled }: Props) {
  return (
    <PropertyLookSection title="Colours" hint="Checked for readability on every page.">
      <PropertyLookColoursFields draft={draft} onChange={onChange} disabled={disabled} />
    </PropertyLookSection>
  )
}
