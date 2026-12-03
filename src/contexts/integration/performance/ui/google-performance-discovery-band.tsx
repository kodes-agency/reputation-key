// "How do they find you?": Maps against Search, phone against computer, each a split
// bar in the shown period's category hues with a thin grey split bar under it for the
// compared window, named by its dates. Four numbers sit behind a disclosure for a
// reader who wants the counts.
import { MapPin } from 'lucide-react'
import { CheckInSection } from '#/components/ui/check-in-section'
import { formatNumber } from '#/shared/format/format'
import type { PropertyGooglePerformanceReportV2 } from '#/shared/google-contracts/google-performance-report-contract'
import { BandDisclosure, BandSwatch } from '#/components/ui/check-in-parts'
import { CompareKey } from '#/components/ui/compare-key'
import { cn } from '#/shared/class-names/utils'
import { BAND_INK, COMPARED_BAR } from './google-performance-band-parts'
import { googlePerformanceKeyWords } from './google-performance-compare-words'
import {
  googlePerformanceDiscovery,
  googlePerformancePercentOf,
  type GooglePerformanceShare,
} from './google-performance-discovery-words'
import {
  googlePerformanceFigures,
  googlePerformanceUsedDays,
  googlePerformanceUsedRange,
} from './google-performance-words'

const number = (value: number): string => formatNumber(Math.round(value))

type Side = Readonly<{ name: string; ink: string }>

/** The shown split in its category hues, and under it the compared split as a thin grey bar. */
function SplitBar({
  label,
  first,
  second,
  split,
  comparedWindow,
}: Readonly<{
  label: string
  first: Side
  second: Side
  split: GooglePerformanceShare
  /** The compared window by its dates ("Oct 5 – Nov 1"); null while nothing is compared. */
  comparedWindow: string | null
}>) {
  const pct = googlePerformancePercentOf
  const against =
    split.before === null || comparedWindow === null
      ? ''
      : `; ${comparedWindow}, ${first.name} ${pct(split.before)}`
  const spoken = `${first.name} ${pct(split.share)}, ${second.name} ${pct(1 - split.share)}${against}`
  return (
    <div className="flex flex-col gap-1.5">
      <p className="text-sm font-medium">{label}</p>
      <p className="flex justify-between gap-3 text-sm">
        <span className="inline-flex items-center gap-1.5">
          <BandSwatch ink={first.ink} />
          {first.name} <b className="tabular-nums">{pct(split.share)}</b>
        </span>
        <span className="inline-flex items-center gap-1.5">
          {second.name} <b className="tabular-nums">{pct(1 - split.share)}</b>
          <BandSwatch ink={second.ink} />
        </span>
      </p>
      <div role="img" aria-label={spoken} className="flex flex-col gap-1">
        <div className="flex h-3.5 overflow-hidden rounded-full">
          <span className={first.ink} style={{ width: `${split.share * 100}%` }} />
          <span className={cn('flex-1', second.ink)} />
        </div>
        {split.before === null ? null : (
          <div className="flex h-1.5 gap-0.5" data-slot="compared-split">
            <span
              className={cn('rounded-l-full', COMPARED_BAR)}
              style={{ width: `${split.before * 100}%` }}
            />
            <span className={cn('flex-1 rounded-r-full', COMPARED_BAR)} />
          </div>
        )}
      </div>
    </div>
  )
}

function NumbersTable({
  report,
}: Readonly<{ report: PropertyGooglePerformanceReportV2 }>) {
  const used = googlePerformanceUsedDays(report)
  const figure = (
    key: 'search_phone' | 'search_computer' | 'maps_phone' | 'maps_computer',
  ) => {
    const total = googlePerformanceFigures(report, key).current
    return total === null ? '–' : number(total)
  }
  return (
    <table className="w-full max-w-sm text-sm tabular-nums">
      <caption className="sr-only">
        Profile views by place and device,{' '}
        {googlePerformanceUsedRange(used.current, true)}
      </caption>
      <thead className="text-left text-xs text-muted-foreground">
        <tr>
          <th className="py-1 font-normal" />
          <th className="py-1 text-right font-normal">Phone</th>
          <th className="py-1 text-right font-normal">Computer</th>
        </tr>
      </thead>
      <tbody>
        <tr className="border-t">
          <th className="py-1 text-left font-normal">Maps</th>
          <td className="py-1 text-right">{figure('maps_phone')}</td>
          <td className="py-1 text-right">{figure('maps_computer')}</td>
        </tr>
        <tr className="border-t">
          <th className="py-1 text-left font-normal">Search</th>
          <td className="py-1 text-right">{figure('search_phone')}</td>
          <td className="py-1 text-right">{figure('search_computer')}</td>
        </tr>
      </tbody>
    </table>
  )
}

/** The four hues the shown period wears here, one for each of Maps, Search, phone and computer. */
const CATEGORY_INKS = [
  'var(--chart-1)',
  'var(--chart-2)',
  'var(--chart-4)',
  'var(--chart-5)',
] as const

export function GooglePerformanceDiscoveryBand({
  report,
}: Readonly<{ report: PropertyGooglePerformanceReportV2 }>) {
  const { maps, device, answer, hint } = googlePerformanceDiscovery(report)
  const words = googlePerformanceKeyWords(report)
  const comparedWindow = words === null ? null : words.compared
  return (
    <CheckInSection
      title="How do they find you?"
      icon={<MapPin aria-hidden="true" className="size-4" />}
      answer={answer}
      hint={hint}
    >
      <div className="flex flex-col gap-4 py-2">
        {words === null ? null : (
          <CompareKey
            shape="category"
            categoryInks={CATEGORY_INKS}
            shown={`${words.shown} · a colour for each`}
            compared={words.compared}
          />
        )}
        <SplitBar
          label="Where they saw you"
          first={{ name: 'Maps', ink: BAND_INK.maps }}
          second={{ name: 'Search', ink: BAND_INK.search }}
          split={maps}
          comparedWindow={comparedWindow}
        />
        <SplitBar
          label="What they used"
          first={{ name: 'Phone', ink: BAND_INK.phone }}
          second={{ name: 'Computer', ink: BAND_INK.computer }}
          split={device}
          comparedWindow={comparedWindow}
        />
        <BandDisclosure
          label="Numbers"
          lead={
            maps.before !== null && device.before !== null && comparedWindow !== null ? (
              <p className="text-xs text-muted-foreground">
                {comparedWindow}: {googlePerformancePercentOf(maps.before)} Maps,{' '}
                {googlePerformancePercentOf(device.before)} phone
              </p>
            ) : undefined
          }
        >
          <NumbersTable report={report} />
        </BandDisclosure>
      </div>
    </CheckInSection>
  )
}
