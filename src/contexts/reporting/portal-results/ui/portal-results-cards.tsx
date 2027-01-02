import { QrCode, Star, Link2, Languages, Clock } from 'lucide-react'
import type { PortalAnalyticsData } from '#/contexts/reporting/portal-results/contracts'
import { CheckInSection } from '#/components/ui/check-in-section'
import { InlineLink } from '#/components/ui/inline-link'
import { portalResultsCheckIn } from './portal-results-check-in'
import { portalResultsQuietLines } from './portal-results-quiet-lines'
import { BandChangeLine } from './portal-results-band-change'
import { scanDaysLine } from './portal-results-period-words'
import { PortalResultsTrend } from './portal-results-trend'
import { trendComparison } from './portal-results-trend-key'
import { PortalResultsLinks } from './portal-results-links'
import { RESULTS_LINK_CLASS, type PortalResultsPlace } from './portal-results-place'
import { INBOX_WAITING_QUEUE } from '#/components/features/portal/portal-overview/portal-overview-inbox'

type CardsProps = Readonly<{ data: PortalAnalyticsData; place?: PortalResultsPlace }>

function Evidence({ lines }: Readonly<{ lines: readonly string[] }>) {
  return lines.map((line) => (
    <p key={line} className="py-2 text-sm text-muted-foreground">
      {line}
    </p>
  ))
}

function chartIsDrawn({ data, place }: CardsProps): boolean {
  const { value, evidence } = data.kpis.scans
  return (
    place?.scansCounted !== false &&
    value !== null &&
    value > 0 &&
    evidence.state === 'ready' &&
    data.periodView.scanDays === null
  )
}

function ScansEvidence({ data, place }: CardsProps) {
  const scans = data.kpis.scans.value
  return (
    <>
      {place && (place.scansCounted === false || scans === 0) ? (
        <InlineLink
          to="/properties/$propertyId/portals/$portalId"
          params={{ propertyId: place.propertyId, portalId: place.portalId }}
          search={{ tab: 'share' }}
          className={RESULTS_LINK_CLASS}
        >
          See the code
        </InlineLink>
      ) : null}
      {chartIsDrawn({ data, place }) ? (
        <PortalResultsTrend
          key={`${data.localDays.start}:${data.localDays.end}`}
          series={data.series}
          markers={data.versionMarkers}
          comparison={trendComparison(data, new Date().getFullYear())}
        />
      ) : null}
      {data.periodView.scanDays !== null ? (
        <p className="py-2 text-sm text-muted-foreground">
          {scanDaysLine(data.periodView.scanDays)}
        </p>
      ) : null}
    </>
  )
}

function NotesEvidence({
  notes,
  place,
}: Readonly<{ notes: string | null; place?: PortalResultsPlace }>) {
  if (notes === null) return null
  return (
    <>
      <p className="py-2 text-sm text-muted-foreground">{notes}</p>
      {/* The Inbox has no filter per portal: open the Property’s private-notes queue. */}
      {place?.canOpenInbox ? (
        <InlineLink
          to="/inbox"
          search={{ propertyId: place.propertyId, queue: INBOX_WAITING_QUEUE }}
          className={RESULTS_LINK_CLASS}
        >
          Read in inbox
        </InlineLink>
      ) : null}
    </>
  )
}

function QuietLines({ data, place }: CardsProps) {
  const quiet = portalResultsQuietLines(data, place?.scansCounted ?? true)
  const lines = [
    { Icon: QrCode, line: quiet.channel },
    { Icon: Languages, line: quiet.language },
    { Icon: Clock, line: quiet.busiest },
  ]
  return (
    <div className="space-y-2">
      {lines.map(({ Icon, line }) =>
        line ? (
          <p key={line} className="flex items-start gap-2 text-sm text-muted-foreground">
            <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            {line}
          </p>
        ) : null,
      )}
    </div>
  )
}

export function PortalResultsCards({ data, place }: CardsProps) {
  const cards = portalResultsCheckIn(data, place)
  return (
    <>
      <CheckInSection
        title="Are customers using it?"
        icon={<QrCode aria-hidden="true" className="size-4" />}
        answer={cards.using.answer}
        tone={cards.using.tone}
        hint={cards.using.hint ?? undefined}
        aside={<BandChangeLine change={cards.using.change} />}
      >
        <Evidence lines={cards.using.lines} />
        <ScansEvidence data={data} place={place} />
      </CheckInSection>
      <CheckInSection
        title="Are they happy?"
        icon={<Star aria-hidden="true" className="size-4" />}
        answer={cards.happy.answer}
        tone={cards.happy.tone}
        hint={cards.happy.hint ?? undefined}
        aside={<BandChangeLine change={cards.happy.change} />}
      >
        <Evidence lines={cards.happy.lines} />
        <NotesEvidence notes={cards.notes ?? null} place={place} />
      </CheckInSection>
      <CheckInSection
        title="Are they going on to Google?"
        icon={<strong aria-hidden="true">G</strong>}
        answer={cards.google.answer}
        tone={cards.google.tone}
        hint={cards.google.hint ?? undefined}
        aside={<BandChangeLine change={cards.google.change} />}
      >
        <Evidence lines={cards.google.lines} />
      </CheckInSection>
      {cards.links && data.linkTaps ? (
        <CheckInSection
          title="What else do they tap?"
          icon={<Link2 aria-hidden="true" className="size-4" />}
          answer={cards.links.answer}
          tone={cards.links.tone}
          hint={cards.links.hint ?? undefined}
        >
          {cards.links.lines.length > 0 ? (
            <Evidence lines={cards.links.lines} />
          ) : (
            <PortalResultsLinks taps={data.linkTaps} place={place} />
          )}
        </CheckInSection>
      ) : null}
      <QuietLines data={data} place={place} />
    </>
  )
}
