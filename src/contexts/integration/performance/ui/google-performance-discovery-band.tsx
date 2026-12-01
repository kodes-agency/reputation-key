// "How do they find you?": Maps against Search, phone against computer, each a
// split bar with a mark where the share stood before. Four numbers sit behind a
// disclosure for a reader who wants the counts.
import { MapPin } from 'lucide-react'
import { CheckInSection } from '#/components/ui/check-in-section'
import { formatNumber } from '#/shared/format/format'
import type { PropertyGooglePerformanceReportV2 } from '#/shared/google-contracts/google-performance-report-contract'
import { BandDisclosure, BandSwatch } from '#/components/ui/check-in-parts'
import { BAND_INK } from './google-performance-band-parts'
import {
  googlePerformanceDiscovery,
  googlePerformanceFigures,
  googlePerformancePercentOf,
  googlePerformanceUsedDays,
  googlePerformanceUsedRange,
  type GooglePerformanceShare,
} from './google-performance-words'

const number = (value: number): string => formatNumber(Math.round(value))

type Side = Readonly<{ name: string; ink: string }>

function SplitBar({
  label,
  first,
  second,
  split,
}: Readonly<{
  label: string
  first: Side
  second: Side
  split: GooglePerformanceShare
}>) {
  const pct = googlePerformancePercentOf
  const spoken = `${first.name} ${pct(split.share)}, ${second.name} ${pct(1 - split.share)}${split.before === null ? '' : `; before, ${first.name} ${pct(split.before)}`}`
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
      <div role="img" aria-label={spoken} className="relative flex h-3 rounded-full">
        <span
          className={`rounded-l-full ${first.ink}`}
          style={{ width: `${split.share * 100}%` }}
        />
        <span className={`flex-1 rounded-r-full ${second.ink}`} />
        {split.before === null ? null : (
          <span
            className="absolute -inset-y-0.5 w-0.5 -translate-x-1/2 rounded-full bg-foreground"
            style={{ left: `${split.before * 100}%` }}
          />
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

export function GooglePerformanceDiscoveryBand({
  report,
}: Readonly<{ report: PropertyGooglePerformanceReportV2 }>) {
  const { maps, device, answer, hint } = googlePerformanceDiscovery(report)
  return (
    <CheckInSection
      title="How do they find you?"
      icon={<MapPin aria-hidden="true" className="size-4" />}
      answer={answer}
      hint={hint}
    >
      <div className="flex flex-col gap-4 py-2">
        <SplitBar
          label="Where they saw you"
          first={{ name: 'Maps', ink: BAND_INK.maps }}
          second={{ name: 'Search', ink: BAND_INK.search }}
          split={maps}
        />
        <SplitBar
          label="What they used"
          first={{ name: 'Phone', ink: BAND_INK.phone }}
          second={{ name: 'Computer', ink: BAND_INK.computer }}
          split={device}
        />
        <BandDisclosure
          label="Numbers"
          lead={
            maps.before !== null && device.before !== null ? (
              <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <span
                  aria-hidden="true"
                  className="inline-block h-3 w-0.5 rounded-full bg-foreground"
                />
                Before: {googlePerformancePercentOf(maps.before)} Maps,{' '}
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
