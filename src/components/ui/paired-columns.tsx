// Paired columns (VISUAL-SYSTEM §3, §7): per day or week, the period you picked as a
// full column on the left and the period you compare it with as a thinner grey one
// beside it, both values printed. One zero-based scale; a column still counting is
// hatched; a pair whose compared side was never counted shows the picked column
// alone over a hatch band. Pointer, touch and keyboard share the chosen pair, and
// the list under the plot says the same without relying on height.
import {
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react'
import { useBarSelection } from '#/components/hooks/use-bar-selection'
import { cn } from '#/shared/class-names/utils'
import {
  pairedColumnsView,
  type PairedColumnItem,
  type PairedColumnView,
} from './paired-columns-model'

export type { PairedColumnItem } from './paired-columns-model'

type Props = Readonly<{
  /** What the columns count, above them. */
  caption: string
  compact?: boolean
  columns: readonly PairedColumnItem[]
  /** Draw the compared period beside each column. */
  showCompared: boolean
  /** Names the keyboard stop: "Scans; use left and right arrows to inspect each week." */
  label: string
  /** Under the columns until one is chosen. */
  hint: string
  /** Names what the hatch band stands for: "Not counted in Aug 6 – 19". */
  notCountedWords?: string | null
  /** The key, above the plot. */
  compareKey?: ReactNode
}>

const PLOT_REM = 8
const PLOT = { height: `${PLOT_REM}rem` } as const
const PAN = { touchAction: 'pan-y' } as const
const PAIR_WIDTH = { maxWidth: '3.5rem' } as const
const COMPARED_SHARE = 0.6
/** A pair's widest figure needs this many px a character; the compared bar is about 37% of the pair. */
const FIGURE_CHAR_PX = 7
const COMPARED_BAR_SHARE = 0.375
const PAIR_MAX_PX = 56

/** The plot's width, 0 until it is measured (the server draws the wide form). */
function useWidth() {
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  useEffect(() => {
    const node = ref.current
    if (node === null || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setWidth(entry.contentRect.width)
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  return { ref, width }
}

/** "Not complete yet": the one hatch of the comparison grammar. */
const HATCH: CSSProperties = {
  backgroundImage:
    'repeating-linear-gradient(135deg, var(--chart-hatch-line) 0 2px, var(--chart-hatch-bg) 2px 6px)',
}
const SHOWN_OPEN: CSSProperties = { ...HATCH, borderColor: 'var(--chart-1)' }
const COMPARED_BAR: CSSProperties = {
  background: 'var(--chart-compared-fill)',
  borderColor: 'var(--chart-compared)',
}

/** A column's own height, never shorter than a sliver so a small count is still a mark. */
const barHeight = (percent: number): CSSProperties => ({
  height: `${percent}%`,
  minHeight: percent > 0 ? 3 : 0,
})

/** One side of a pair: its column and, above it, its value (which never dims with it). */
function Side({
  side,
  percent,
  figure,
  share,
  dimmed,
  chosen = false,
  barClass,
  barStyle,
}: Readonly<{
  side: 'shown' | 'compared'
  percent: number
  figure: string | null
  share: number
  dimmed: boolean
  chosen?: boolean
  barClass: string
  barStyle?: CSSProperties
}>) {
  return (
    <div className="relative h-full min-w-0" style={{ flex: `${share} 1 0` }}>
      <div
        data-bar={side}
        className={cn(
          'absolute inset-x-0 bottom-0 rounded-t-sm',
          barClass,
          chosen && percent > 0 && 'outline-2 outline-offset-2 outline-primary',
        )}
        style={{ ...barHeight(percent), opacity: dimmed ? 0.7 : 1, ...barStyle }}
      />
      {figure === null ? null : (
        <span
          className={cn(
            'absolute inset-x-0 pb-1 text-center text-xs tabular-nums',
            side === 'compared' ? 'text-muted-foreground' : 'font-medium text-foreground',
          )}
          style={{ bottom: percent > 0 ? `max(3px, ${percent}%)` : 0 }}
        >
          {figure}
        </span>
      )}
    </div>
  )
}

function Pair({
  view,
  showCompared,
  chosen,
  dimmed,
  spotlightMatched,
  stacked,
}: Readonly<{
  view: PairedColumnView
  showCompared: boolean
  chosen: boolean
  dimmed: boolean
  spotlightMatched: boolean
  stacked: boolean
}>) {
  const { column } = view
  const hasFigures = view.shownFigure !== null || view.comparedFigure !== null
  return (
    <div
      data-pair={view.item.key}
      data-counted={column.notCounted ? 'no' : 'yes'}
      className={cn(
        'relative flex h-full min-w-0 flex-1 items-end justify-center',
        spotlightMatched && view.inMatched && 'bg-muted/60',
      )}
      style={showCompared && column.notCounted ? HATCH : undefined}
    >
      {stacked && hasFigures ? (
        <span
          className="absolute inset-x-0 flex flex-col items-center pb-1 text-xs leading-4 tabular-nums"
          style={{
            bottom: `max(3px, ${Math.max(view.shownPercent, view.comparedPercent ?? 0)}%)`,
          }}
        >
          <span className="font-medium text-foreground">{view.shownFigure}</span>
          <span className="text-muted-foreground">{view.comparedFigure}</span>
        </span>
      ) : null}
      <div className="flex h-full w-full gap-0.5" style={PAIR_WIDTH}>
        <Side
          side="shown"
          percent={view.shownPercent}
          figure={stacked ? null : view.shownFigure}
          share={1}
          dimmed={dimmed}
          chosen={chosen}
          barClass={column.soFar ? 'border border-solid' : 'bg-chart-1'}
          barStyle={column.soFar ? SHOWN_OPEN : undefined}
        />
        {showCompared && view.comparedPercent !== null ? (
          <Side
            side="compared"
            percent={view.comparedPercent}
            figure={stacked ? null : view.comparedFigure}
            share={COMPARED_SHARE}
            dimmed={dimmed}
            barClass="border"
            barStyle={COMPARED_BAR}
          />
        ) : null}
      </div>
    </div>
  )
}

function Labels({
  views,
  many,
}: Readonly<{ views: readonly PairedColumnView[]; many: boolean }>) {
  return (
    <div
      className={cn(
        'flex gap-1 text-center text-muted-foreground',
        many ? 'text-xs' : 'text-sm',
      )}
    >
      {views.map((view, index) => (
        <span
          key={view.item.key}
          className={cn(
            'flex min-w-0 flex-1 justify-center',
            // The ends keep their words inside the plot, so a long line never scrolls the page.
            many && index === 0 && 'justify-start',
            many && index === views.length - 1 && 'justify-end',
          )}
        >
          <span
            className={cn(
              many ? 'shrink-0 whitespace-nowrap' : 'min-w-0 break-words',
              view.item.strong === true && 'font-bold text-foreground',
              // Every third until the plot has room for them all, so no two ever touch.
              many &&
                index % 3 !== 0 &&
                index !== views.length - 1 &&
                'hidden @3xl:inline',
            )}
          >
            {view.item.label}
            {view.item.sublabel ? (
              <>
                <br />
                {view.item.sublabel}
              </>
            ) : null}
            {view.underAxis === null ? null : (
              <>
                <br />
                <span className="text-xs tabular-nums">{view.underAxis}</span>
              </>
            )}
          </span>
        </span>
      ))}
    </div>
  )
}

export function PairedColumns({
  caption,
  compact = false,
  columns,
  showCompared,
  label,
  hint,
  notCountedWords = null,
  compareKey,
}: Props) {
  const id = useId()
  const model = pairedColumnsView(columns, showCompared)
  const { active, selected, interactionProps } = useBarSelection(model.views.length)
  const { ref: plotRef, width } = useWidth()
  if (model.views.length === 0) return null
  const many = model.views.length > 7
  const widestFigure = Math.max(
    0,
    ...model.views
      .flatMap((view) => [view.shownFigure, view.comparedFigure])
      .map((f) => f?.length ?? 0),
  )
  // Two figures side by side need room over each bar; where the pair cannot give it they stack.
  const stacked =
    model.valuesAt === 'above' &&
    width > 0 &&
    Math.min(width / model.views.length, PAIR_MAX_PX) * COMPARED_BAR_SHARE <
      widestFigure * FIGURE_CHAR_PX
  return (
    <figure aria-labelledby={id} className="flex flex-col gap-2 py-2">
      <figcaption
        id={id}
        className={compact ? 'sr-only' : 'text-sm text-muted-foreground'}
      >
        {caption}
      </figcaption>
      {compareKey}
      <div
        role="group"
        tabIndex={0}
        aria-label={label}
        aria-describedby={`${id}-value`}
        className="min-w-0 rounded focus-ring"
        style={PAN}
        {...interactionProps}
      >
        <div
          ref={plotRef}
          aria-hidden="true"
          className={cn('@container', stacked ? 'pt-10' : 'pt-6')}
        >
          <div
            className={cn(
              'relative flex items-end gap-1 border-b',
              compact && 'h-12 @lg:h-20',
            )}
            style={compact ? undefined : PLOT}
          >
            {model.views.map((view, index) => (
              <Pair
                key={view.item.key}
                view={view}
                showCompared={showCompared}
                chosen={active !== null && index === selected}
                dimmed={active !== null && index !== selected}
                spotlightMatched={model.hasUncounted}
                stacked={stacked}
              />
            ))}
          </div>
          {model.views.some((view) => view.item.mark === true) ? (
            <div className="flex h-4 items-center gap-1">
              {model.views.map((view) => (
                <span key={view.item.key} className="flex min-w-0 flex-1 justify-center">
                  {view.item.mark === true ? (
                    <span className="size-1.5 rounded-full bg-primary" />
                  ) : null}
                </span>
              ))}
            </div>
          ) : null}
          <Labels views={model.views} many={many} />
        </div>
      </div>
      {model.hasUncounted && notCountedWords !== null ? (
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <span
            aria-hidden="true"
            className="inline-block h-2.5 w-4 shrink-0 rounded-xs border"
            style={{ ...HATCH, borderColor: 'var(--chart-compared)' }}
          />
          {notCountedWords}
        </p>
      ) : null}
      <p
        id={`${id}-value`}
        aria-live="polite"
        className="min-h-5 text-sm text-muted-foreground"
      >
        {active === null ? hint : model.views[selected]?.item.line}
      </p>
      <ul className="sr-only" aria-label={caption}>
        {model.views.map((view) => (
          <li key={view.item.key}>{view.item.line}</li>
        ))}
      </ul>
    </figure>
  )
}
