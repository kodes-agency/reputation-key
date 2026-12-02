// The pieces of the search words band: a paired bar row per group, what changed, and every search grouped. The words are worked out in
// google-search-words-view.ts; these only draw them.
import { BandSwatch } from '#/components/ui/check-in-parts'
import { cn } from '#/shared/class-names/utils'
import { MetricDelta } from '#/components/ui/metric-delta'
import type { GooglePerformanceChangeV2 } from '#/shared/google-contracts/google-performance-report-contract'
import { BAND_INK } from './google-performance-band-parts'
import type { GroupId } from './google-search-words-groups'
import type { SearchListGroup } from './google-search-words-list'
import { formatNumber } from '#/shared/format/format'
import { SEARCH_GROUP_LABEL } from './google-search-words-view'
import type { GroupLine, NewsLine } from './google-search-words-view'

const GROUP_INK: Readonly<Record<GroupId, string>> = {
  name: BAND_INK.groupName,
  area: BAND_INK.groupArea,
  want: BAND_INK.groupWant,
  kind: BAND_INK.groupKind,
  other: BAND_INK.groupOther,
}

/** The group hues as colours, for the key's run of swatches. */
export const GROUP_VARS: readonly string[] = [
  'var(--chart-1)',
  'var(--chart-2)',
  'var(--chart-4)',
  'var(--chart-3)',
  'var(--chart-5)',
]

/**
 * A group's bars on one shared scale: the month you picked in the group's hue,
 * the compared month in grey with its outline (VISUAL-SYSTEM §6). Both count the
 * same matched phrases as the number and the change beside them.
 */
function PairedBars({ group }: Readonly<{ group: GroupLine }>) {
  return (
    <div
      role="img"
      aria-label={group.barWords}
      data-slot="search-word-bars"
      className="col-span-2 flex flex-col gap-1"
    >
      <span className="flex h-2.5 items-center">
        <span
          data-bar="shown"
          className={cn('h-full rounded-full', GROUP_INK[group.id])}
          style={{ width: `${group.bars.shown * 100}%` }}
        />
      </span>
      {group.bars.compared === null ? null : (
        <span className="flex h-1.5 items-center">
          <span
            data-bar="compared"
            className="h-full rounded-full border border-chart-compared bg-chart-compared-fill"
            style={{ width: `${group.bars.compared * 100}%` }}
          />
        </span>
      )}
    </div>
  )
}

/** A change on the one renderer: the count, then the percent, naming the compared month. */
export function SearchChange({
  change,
  comparedName,
}: Readonly<{ change: GooglePerformanceChangeV2; comparedName: string }>) {
  return (
    <MetricDelta
      unit="count"
      value={change.diff}
      percent={change.percent}
      noise={change.noise}
      noneIn={comparedName}
      comparisonLabel={`vs ${comparedName}`}
      className="text-sm"
    />
  )
}

/** One row per group: its name and examples, its figure and the compared one, paired bars, its change. */
export function GroupLines({
  groups,
  comparedName,
}: Readonly<{ groups: readonly GroupLine[]; comparedName: string }>) {
  return (
    <ul className="flex flex-col divide-y">
      {groups.map((group) => (
        <li
          key={group.id}
          data-slot="search-word-group"
          data-group={group.id}
          className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 py-2"
        >
          <span className="flex items-center gap-2 text-sm font-medium">
            <BandSwatch ink={GROUP_INK[group.id]} />
            {group.label}
          </span>
          <span className="text-right text-sm font-medium tabular-nums">
            {group.value}
            {group.unit ? (
              <span className="ml-1 text-xs font-normal text-muted-foreground">
                {group.unit}
              </span>
            ) : null}
            {group.was ? (
              <span className="ml-1 text-xs font-normal text-muted-foreground">
                · {group.was}
              </span>
            ) : null}
          </span>
          <span className="min-w-0 break-words text-xs text-muted-foreground">
            {group.line}
          </span>
          <span className="text-right text-xs text-muted-foreground">{group.share}</span>
          {group.bars.shown > 0 || group.bars.compared ? (
            <PairedBars group={group} />
          ) : null}
          {group.change ? (
            <span className="col-span-2 text-right">
              {group.change.kind === 'change' ? (
                <SearchChange change={group.change.change} comparedName={comparedName} />
              ) : (
                <span className="text-xs text-muted-foreground">{group.change.text}</span>
              )}
            </span>
          ) : null}
        </li>
      ))}
    </ul>
  )
}

/** "New in November" and "Moved most", behind a tap. */
export function NewsLines({ lines }: Readonly<{ lines: readonly NewsLine[] }>) {
  return (
    <div className="flex flex-col gap-2 text-sm">
      {lines.map((line) => (
        <div key={line.title} data-slot="search-word-news">
          <p className="font-medium">{line.title}</p>
          <ul className="flex flex-col gap-0.5">
            {line.items.map((item) => (
              <li key={item.keyword} className="break-words">
                {item.keyword}{' '}
                <span className="text-xs text-muted-foreground">{item.figure}</span>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  )
}

/** Every search of the month, grouped: counts with a bar, then the small ones. */
export function GroupedSearchList({
  groups,
}: Readonly<{ groups: readonly SearchListGroup[] }>) {
  return (
    <div
      tabIndex={0}
      role="region"
      aria-label="Every search, grouped, scrollable"
      className="flex max-h-96 flex-col gap-4 overflow-y-auto rounded-md outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
    >
      {groups.map((group) => (
        <section
          key={group.id}
          data-slot="search-word-list-group"
          className="flex flex-col gap-1"
        >
          <p className="flex items-center gap-2 text-sm font-medium">
            <BandSwatch ink={GROUP_INK[group.id]} />
            {SEARCH_GROUP_LABEL[group.id]}
          </p>
          {group.counted.length > 0 ? (
            <ul className="flex flex-col gap-1">
              {group.counted.map((row) => (
                <li
                  key={row.keyword}
                  data-slot="search-word-row"
                  className="flex flex-col gap-0.5"
                >
                  <span className="flex items-baseline justify-between gap-3 text-sm">
                    <span className="min-w-0 break-words">{row.keyword}</span>
                    <span className="shrink-0 tabular-nums">
                      {formatNumber(row.value)}
                      {row.was ? (
                        <span className="ml-1 text-xs text-muted-foreground">
                          · {row.was}
                        </span>
                      ) : null}
                    </span>
                  </span>
                  <span aria-hidden="true" className="flex h-1.5 items-center">
                    <span
                      className={cn('h-full rounded-full', GROUP_INK[group.id])}
                      style={{ width: `${row.width}%` }}
                    />
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
          {group.small.length > 0 ? (
            <div className="text-xs text-muted-foreground">
              <p>
                {group.smallLabel[0]?.toUpperCase()}
                {group.smallLabel.slice(1)}:
              </p>
              <ul className="mt-1 flex flex-wrap gap-1">
                {group.small.map((keyword) => (
                  <li
                    key={keyword}
                    data-slot="search-word-small"
                    className="break-words rounded-md border px-1.5 py-0.5"
                  >
                    {keyword}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </section>
      ))}
    </div>
  )
}
