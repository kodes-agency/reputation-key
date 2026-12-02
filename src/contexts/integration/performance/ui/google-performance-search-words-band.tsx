// "What did they search for?": the month's searches that showed the profile,
// grouped by what people were looking for. The answer first, one bar split into
// groups, one line per group, every search behind "See every search". Google
// sends search words once a month, so the band reads its own month whatever the
// period.
import { useMemo, type ReactNode } from 'react'
import { Search } from 'lucide-react'
import { Button } from '#/components/ui/button'
import { CheckInSection } from '#/components/ui/check-in-section'
import { Skeleton } from '#/components/ui/skeleton'
import { BandDisclosure } from '#/components/ui/check-in-parts'
import type { BusinessFamily } from '#/shared/google-contracts/google-business-family'
import type { PropertyGoogleSearchWordsReportV1 } from '#/shared/google-contracts/google-search-words-contract'
import { GooglePerformanceChange } from './google-performance-band-parts'
import { googlePerformanceErrorWords } from './google-performance-status-words'
import { areaTermsFromAddress } from './google-search-words-area'
import {
  GroupBar,
  GroupedSearchList,
  GroupLines,
  NewsLines,
} from './google-search-words-parts'
import {
  searchWordsMonthLabel,
  searchWordsView,
  type SearchWordsView,
  type SwitchPeriod,
} from './google-search-words-view'
import {
  useGoogleSearchWords,
  type GoogleSearchWordsServerFns,
} from './use-google-search-words'

const TITLE = 'What did they search for?'
const ICON = <Search aria-hidden="true" className="size-4" />

type GroupsView = Extract<SearchWordsView, { kind: 'groups' }>

function SwitchButton({
  target,
  onSwitch,
}: Readonly<{ target: SwitchPeriod; onSwitch: (month: string) => void }>) {
  return (
    <div className="flex flex-col items-start gap-1">
      <Button variant="outline" size="sm" onClick={() => onSwitch(target.month)}>
        Switch the page to {target.label}
      </Button>
      <p className="text-xs text-muted-foreground">
        This changes the period for the whole page, not only this band.
      </p>
    </div>
  )
}

function Said({
  answer,
  hint,
  children,
}: Readonly<{ answer: string; hint?: string; children?: ReactNode }>) {
  return (
    <CheckInSection title={TITLE} icon={ICON} answer={answer} {...(hint ? { hint } : {})}>
      <div className="flex flex-col items-start gap-2 py-2 text-sm text-muted-foreground">
        {children}
      </div>
    </CheckInSection>
  )
}

function CompareLine({
  compare,
}: Readonly<{ compare: NonNullable<GroupsView['compare']> }>) {
  return (
    <p className="flex flex-wrap items-baseline gap-x-2 text-sm text-muted-foreground">
      <span>{compare.lead}</span>
      {compare.change ? <GooglePerformanceChange change={compare.change} /> : null}
    </p>
  )
}

function GroupsBand({
  view,
  monthLabel,
  onSwitchPeriod,
}: Readonly<{
  view: GroupsView
  monthLabel: string
  onSwitchPeriod: (month: string) => void
}>) {
  return (
    <CheckInSection
      title={TITLE}
      icon={ICON}
      answer={view.answer}
      hint={view.hint}
      aside={
        <div className="flex flex-col items-start gap-2 text-xs text-muted-foreground">
          {view.early ? (
            <>
              <p>{view.early.text}</p>
              <SwitchButton target={view.early.switchTo} onSwitch={onSwitchPeriod} />
            </>
          ) : null}
          <p>{view.monthLine}</p>
          {view.compare ? <CompareLine compare={view.compare} /> : null}
          {view.comparisonCut ? <p>{view.comparisonCut}</p> : null}
        </div>
      }
    >
      <div className="flex flex-col gap-3 py-2">
        <p className="text-xs text-muted-foreground">{view.caption}</p>
        <GroupBar
          bar={view.bar}
          barBefore={view.barBefore}
          monthShort={view.monthShort}
          comparisonShort={view.comparisonShort}
          monthLabel={monthLabel}
        />
        <GroupLines groups={view.groups} />
        {view.changesNote ? (
          <p className="text-xs text-muted-foreground">{view.changesNote}</p>
        ) : null}
        <p className="text-xs text-muted-foreground">{view.coverage}</p>
        {view.news.length > 0 ? (
          <BandDisclosure label="What's new and what moved">
            <NewsLines lines={view.news} />
          </BandDisclosure>
        ) : null}
        <BandDisclosure label="See every search">
          <GroupedSearchList groups={view.list} />
        </BandDisclosure>
      </div>
    </CheckInSection>
  )
}

function GoogleSearchWordsBandView({
  report,
  propertyName,
  areaTerms,
  family,
  periodKey,
  confirmedThrough,
  onSwitchPeriod,
}: Readonly<{
  report: PropertyGoogleSearchWordsReportV1
  propertyName: string
  areaTerms: readonly string[]
  family: BusinessFamily | null
  periodKey: string
  confirmedThrough: string
  onSwitchPeriod: (month: string) => void
}>) {
  const view = useMemo(
    () =>
      searchWordsView({
        report,
        propertyName,
        areaTerms,
        family,
        periodKey,
        confirmedThrough,
      }),
    [report, propertyName, areaTerms, family, periodKey, confirmedThrough],
  )
  if (view.kind === 'not_in_yet') {
    return (
      <Said answer={view.answer} hint={view.hint}>
        <SwitchButton target={view.switchTo} onSwitch={onSwitchPeriod} />
      </Said>
    )
  }
  if (view.kind === 'empty') {
    return (
      <Said answer={view.answer} hint={view.hint}>
        <p>{view.monthLine}</p>
      </Said>
    )
  }
  return (
    <GroupsBand
      view={view}
      monthLabel={searchWordsMonthLabel(report.month)}
      onSwitchPeriod={onSwitchPeriod}
    />
  )
}

function Skeletons() {
  return (
    <div
      role="status"
      aria-label="Loading search words"
      className="flex flex-col gap-2 py-2"
    >
      <Skeleton className="h-4 w-48 max-w-full" />
      <Skeleton className="h-4 w-full" />
      <Skeleton className="h-4 w-3/4" />
    </div>
  )
}

/** What is said while a month loads: the month asked for by name, or the latest one. */
const loadingWords = (month: string | undefined): string =>
  month
    ? `Reading the search words for ${searchWordsMonthLabel(month)}…`
    : 'Reading the latest search words…'

type Words = ReturnType<typeof useGoogleSearchWords>

/** What the band says when it has no report: cleared, loading, out of range, or failed. */
function WordsStatus({
  words,
  month,
}: Readonly<{ words: Words; month: string | undefined }>) {
  if (words.cleared) {
    return (
      <Said answer="Search words were cleared">
        <p>
          They are shown for a short while, then cleared, and for good when you leave.
        </p>
        <Button variant="outline" size="sm" onClick={words.refresh}>
          Show them again
        </Button>
      </Said>
    )
  }
  if (words.isPending) {
    return (
      <CheckInSection title={TITLE} icon={ICON} answer={loadingWords(month)}>
        <Skeletons />
      </CheckInSection>
    )
  }
  if (words.result?.status === 'unavailable') {
    return words.result.reason === 'month_out_of_range' ? (
      <Said
        answer={
          month
            ? `Google has no search words for ${searchWordsMonthLabel(month)}`
            : 'Google has no search words for that month'
        }
      >
        <p>
          Google sends search words for whole months, and only for a while back. Pick a
          more recent month.
        </p>
      </Said>
    ) : (
      <Said answer="Search words are not available right now">
        <p>The rest of this page is not affected.</p>
      </Said>
    )
  }
  return (
    <Said answer="Search words could not be loaded">
      <p>
        {words.errorResult
          ? googlePerformanceErrorWords(words.errorResult.errorCode)
          : 'Google did not answer.'}
      </p>
      <Button
        variant="outline"
        size="sm"
        disabled={words.isFetching}
        onClick={words.refresh}
      >
        Try again
      </Button>
    </Said>
  )
}

/**
 * The band with its own leased read. The month is the page's when the page is
 * on a whole month Google has published; any other period reads the latest.
 */
export function GooglePerformanceSearchWordsBand({
  propertyId,
  propertyName,
  address = null,
  businessFamily = null,
  periodKey,
  confirmedThrough,
  month,
  comparing = true,
  onSwitchPeriod,
  serverFns,
}: Readonly<{
  propertyId: string
  propertyName: string
  /** The Property's address as imported: its end names the town, region and postal code. */
  address?: string | null
  /** The broad kind of business, which picks the word lists; null for any other. */
  businessFamily?: BusinessFamily | null
  /** The page's period key, to say whether the month shown is the one asked for. */
  periodKey: string
  /** The local date of the day before today: says whether Google's newest month is in yet. */
  confirmedThrough: string
  /** `YYYY-MM` to read, or undefined for the latest month Google has. */
  month: string | undefined
  /** The Compare switch is on: the month before is read and drawn. Off: the month alone. */
  comparing?: boolean
  /** Moves the whole page to a month, from "Switch the page to …". */
  onSwitchPeriod: (month: string) => void
  serverFns: GoogleSearchWordsServerFns
}>) {
  const words = useGoogleSearchWords({ propertyId, month, comparing, serverFns })
  const areaTerms = useMemo(() => areaTermsFromAddress(address), [address])

  if (!words.cleared && words.report) {
    return (
      <GoogleSearchWordsBandView
        report={words.report}
        propertyName={propertyName}
        areaTerms={areaTerms}
        family={businessFamily}
        periodKey={periodKey}
        confirmedThrough={confirmedThrough}
        onSwitchPeriod={onSwitchPeriod}
      />
    )
  }
  return <WordsStatus words={words} month={month} />
}
