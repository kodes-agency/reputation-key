// The pieces of the search words band: one bar split into groups, one line per
// group, what changed, and every search grouped. The words are worked out in
// google-search-words-view.ts; these only draw them.
import { cn } from '#/shared/class-names/utils'
import { BAND_INK, GooglePerformanceChange } from './google-performance-band-parts'
import type { GroupId } from './google-search-words-groups'
import type { SearchListGroup } from './google-search-words-list'
import { formatNumber } from '#/shared/format/format'
import { SEARCH_GROUP_LABEL } from './google-search-words-view'
import type { BarSegment, GroupLine, NewsLine } from './google-search-words-view'

const GROUP_INK: Readonly<Record<GroupId, string>> = {
  name: BAND_INK.groupName,
  area: BAND_INK.groupArea,
  want: BAND_INK.groupWant,
  kind: BAND_INK.groupKind,
  other: BAND_INK.groupOther,
}

function Swatch({ id }: Readonly<{ id: GroupId }>) {
  return (
    <span
      aria-hidden="true"
      className={cn('inline-block size-2.5 shrink-0 rounded-full', GROUP_INK[id])}
    />
  )
}

function Bar({
  segments,
  label,
  thin = false,
}: Readonly<{ segments: readonly BarSegment[]; label: string; thin?: boolean }>) {
  const words = segments.map((segment) => segment.tip).join('; ')
  return (
    <div
      role="img"
      aria-label={`${label}: ${words}`}
      className={cn(
        'flex w-full gap-px overflow-hidden rounded-full',
        thin ? 'h-1.5' : 'h-3',
      )}
    >
      {segments.map((segment) => (
        <span
          key={segment.id}
          title={segment.tip}
          style={{ flexGrow: segment.weight }}
          className={cn('min-w-1', GROUP_INK[segment.id])}
        />
      ))}
    </div>
  )
}

/** The month as one bar, and the month before as a thinner one under it when comparing. */
export function GroupBar({
  bar,
  barBefore,
  monthShort,
  comparisonShort,
  monthLabel,
}: Readonly<{
  bar: readonly BarSegment[]
  barBefore: readonly BarSegment[] | null
  monthShort: string
  comparisonShort: string | null
  monthLabel: string
}>) {
  if (bar.length === 0) return null
  if (!barBefore) return <Bar segments={bar} label={monthLabel} />
  return (
    <div className="grid grid-cols-[2.25rem_minmax(0,1fr)] items-center gap-x-2 gap-y-1">
      <span className="text-xs text-muted-foreground">{monthShort}</span>
      <Bar segments={bar} label={monthLabel} />
      <span className="text-xs text-muted-foreground">{comparisonShort}</span>
      <Bar segments={barBefore} label={comparisonShort ?? ''} thin />
    </div>
  )
}

/** One line per group: its name, what it holds, its people and share, and its change. */
export function GroupLines({ groups }: Readonly<{ groups: readonly GroupLine[] }>) {
  return (
    <ul className="flex flex-col divide-y">
      {groups.map((group) => (
        <li
          key={group.id}
          data-slot="search-word-group"
          data-group={group.id}
          className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-0.5 py-2"
        >
          <span className="flex items-center gap-2 text-sm font-medium">
            <Swatch id={group.id} />
            {group.label}
          </span>
          <span className="text-right text-sm font-medium tabular-nums">
            {group.value}
            {group.unit ? (
              <span className="ml-1 text-xs font-normal text-muted-foreground">
                {group.unit}
              </span>
            ) : null}
          </span>
          <span className="min-w-0 break-words text-xs text-muted-foreground">
            {group.line}
          </span>
          <span className="text-right text-xs text-muted-foreground">{group.share}</span>
          {group.change ? (
            <span className="col-span-2 text-right">
              {group.change.kind === 'change' ? (
                <GooglePerformanceChange change={group.change.change} />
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
            <Swatch id={group.id} />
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
                          {row.was}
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
