import { useState } from 'react'
import { CompareSwitch } from '#/components/ui/period-control'
import { RangeControl } from '#/components/ui/range-control'
import { SectionTitle } from '#/components/ui/section-title'
import { FormErrorBanner } from '#/components/forms/form-error-banner'
import { useStaffResults } from './use-staff-results'
import { useStaffAccounts } from './staff-accounts-context'
import { highRatingFromFewGuests } from './staff-rating-hint'
import {
  staffDaysSince,
  staffLastScanWords,
  staffNoScansLately,
} from './staff-no-scans-lately'
import { StaffRatingHint } from './staff-portal-meta'
import { StaffPersonMetrics } from './staff-person-metrics'
import {
  compareDays,
  staffCompareLine,
  type StaffComparePeriod,
} from '../staff-comparison'
import type { StaffMember } from './staff-account-view'

type Period = 'today' | 'week' | 'month' | 'last-month'
const PERIODS: readonly Readonly<{ value: Period; label: string }>[] = [
  { value: 'today', label: 'Today' },
  { value: 'week', label: 'This week' },
  { value: 'month', label: 'This month' },
  { value: 'last-month', label: 'Last month' },
]

const COMPARE_PERIOD: Readonly<Record<Period, StaffComparePeriod>> = {
  today: 'today',
  week: 'week',
  month: 'month',
  'last-month': 'last_month',
}

export function StaffPersonResults({
  member,
  propertyId,
}: Readonly<{ member: StaffMember; propertyId: string }>) {
  const [period, setPeriod] = useState<Period>('month')
  const [compare, setCompare] = useState(false)
  const results = useStaffResults(propertyId, period, compare)
  const accounts = useStaffAccounts()
  const row = results.data?.portals.find((portal) => portal.portalId === member.portalId)
  const property = results.data?.properties.find(
    (candidate) => candidate.propertyId === propertyId,
  )
  const zone = property?.timezone
  const days = compareDays(property?.localDays)
  const against = compare && row && days ? { period: COMPARE_PERIOD[period], days } : null
  const now = row?.kpis.scans.evidence.computedAt ?? new Date()
  const lastScanDays = zone && row ? staffDaysSince(row.lastScanAt, now, zone) : null
  const personalIds = new Set(accounts?.members.map((person) => person.portalId))
  const hint =
    member.portalId &&
    highRatingFromFewGuests(
      (results.data?.portals ?? [])
        .filter((portal) => personalIds.has(portal.portalId))
        .map((portal) => ({
          portalId: portal.portalId,
          scans: portal.kpis.scans.value,
          ratings: portal.kpis.ratings.value,
          average: portal.kpis.avgRating.value,
        })),
    ).has(member.portalId)
  const quiet =
    zone &&
    row &&
    row.kpis.scans.evidence.state === 'ready' &&
    staffNoScansLately({ ...member, lastScanAt: row.lastScanAt, now, timeZone: zone })
  return (
    <section className="space-y-3" aria-label="Results">
      <div className="flex flex-wrap items-center justify-between gap-x-3">
        <SectionTitle>Results</SectionTitle>
        <RangeControl
          variant="select"
          label="Period"
          value={period}
          onValueChange={setPeriod}
          options={PERIODS}
        />
        <CompareSwitch
          on={compare}
          isLoading={compare && results.isFetching && !results.data}
          onToggle={setCompare}
        />
      </div>
      {against ? (
        <p className="text-sm text-muted-foreground">
          {staffCompareLine(against.period, against.days)}
        </p>
      ) : null}
      <FormErrorBanner error={results.error} />
      <StaffPersonMetrics
        kpis={row?.kpis ?? null}
        against={against}
        lastScan={staffLastScanWords(lastScanDays)}
      />
      {hint ? <StaffRatingHint /> : null}
      {quiet ? <p className="text-sm text-muted-foreground">No scans lately</p> : null}
    </section>
  )
}
