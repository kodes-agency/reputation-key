// "What did they search for?": last month's searches that showed the profile,
// each with a bar for now and one for the month before. Google sends search
// words once a month, so the band reads its own month whatever the period.
import { useState, type ReactNode } from 'react'
import { Search } from 'lucide-react'
import { Badge } from '#/components/ui/badge'
import { Button } from '#/components/ui/button'
import { CheckInSection } from '#/components/ui/check-in-section'
import { Skeleton } from '#/components/ui/skeleton'
import { cn } from '#/shared/class-names/utils'
import type { PropertyGoogleSearchWordsReportV1 } from '#/shared/google-contracts/google-search-words-contract'
import { BandDisclosure, BandSwatch } from '#/components/ui/check-in-parts'
import { BAND_INK, GooglePerformanceChange } from './google-performance-band-parts'
import { googlePerformanceErrorWords } from './google-performance-status-words'
import {
  searchWordsMonthLabel,
  searchWordsView,
  SEARCH_WORDS_PREVIEW_ROWS,
} from './google-search-words-view'
import type { SearchWordRowView, SearchWordsView } from './google-search-words-view'
import {
  useGoogleSearchWords,
  type GoogleSearchWordsServerFns,
} from './use-google-search-words'

const TITLE = 'What did they search for?'
const ICON = <Search aria-hidden="true" className="size-4" />

function Bar({
  width,
  ink,
  text,
}: Readonly<{ width: number; ink: string; text: string }>) {
  return (
    <span className="flex items-center gap-2">
      <span className="flex h-2 min-w-0 flex-1 items-center">
        <span className={cn('h-full rounded-full', ink)} style={{ width: `${width}%` }} />
      </span>
      <span className="w-24 shrink-0 text-xs tabular-nums text-muted-foreground">
        {text}
      </span>
    </span>
  )
}

function WordRow({ row }: Readonly<{ row: SearchWordRowView }>) {
  return (
    <li
      data-slot="search-word-row"
      className="grid grid-cols-1 gap-x-4 gap-y-1 py-2 @xl:grid-cols-[minmax(0,1fr)_auto]"
    >
      <span className="sr-only">{row.spoken}</span>
      <div aria-hidden="true" className="flex min-w-0 flex-col gap-1">
        <span className="break-words text-sm font-medium">
          {row.keyword}
          {row.usesName ? (
            <Badge
              variant="neutral"
              data-slot="search-word-tag"
              className="ml-2 font-normal"
            >
              your name
            </Badge>
          ) : null}
        </span>
        <Bar
          width={row.nowWidth}
          ink={row.now.soft ? BAND_INK.nowSoft : BAND_INK.now}
          text={row.now.text}
        />
        {row.before ? (
          <Bar
            width={row.beforeWidth}
            ink={row.before.soft ? BAND_INK.beforeSoft : BAND_INK.before}
            text={row.before.text}
          />
        ) : null}
      </div>
      <span aria-hidden="true" className="self-end text-sm @xl:text-right">
        {row.change ? (
          <GooglePerformanceChange change={row.change} />
        ) : row.note ? (
          <span className="text-xs text-muted-foreground">{row.note}</span>
        ) : null}
      </span>
    </li>
  )
}

function WordList({
  view,
  showAll,
  onToggleAll,
}: Readonly<{ view: SearchWordsView; showAll: boolean; onToggleAll: () => void }>) {
  const shown = showAll ? view.rows : view.rows.slice(0, SEARCH_WORDS_PREVIEW_ROWS)
  const hidden = view.rows.length - SEARCH_WORDS_PREVIEW_ROWS
  return (
    <div className="flex flex-col gap-2">
      <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <span>{view.caption}</span>
        <span className="inline-flex items-center gap-1.5">
          <BandSwatch ink={BAND_INK.now} />
          {view.monthLabel}
        </span>
        {view.comparisonLabel ? (
          <span className="inline-flex items-center gap-1.5">
            <BandSwatch ink={BAND_INK.before} />
            {view.comparisonLabel}
          </span>
        ) : null}
      </p>
      <ol
        // A long list scrolls inside its own box, reachable by keyboard.
        {...(showAll
          ? { tabIndex: 0, 'aria-label': 'All search words, scrollable' }
          : {})}
        className={cn(
          'divide-y',
          showAll &&
            'max-h-96 overflow-y-auto rounded-md outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
        )}
      >
        {shown.map((row) => (
          <WordRow key={row.keyword} row={row} />
        ))}
      </ol>
      {hidden > 0 ? (
        <Button
          variant="link"
          size="sm"
          className="self-start"
          aria-expanded={showAll}
          onClick={onToggleAll}
        >
          {showAll
            ? `Show top ${SEARCH_WORDS_PREVIEW_ROWS}`
            : `Show all ${view.rows.length}`}
        </Button>
      ) : null}
    </div>
  )
}

/** The words as a band: the answer first, the list behind "See the top words" on a phone. */
function GoogleSearchWordsBandView({
  report,
  propertyName,
  periodKey,
}: Readonly<{
  report: PropertyGoogleSearchWordsReportV1
  propertyName: string
  periodKey: string
}>) {
  const [showAll, setShowAll] = useState(false)
  const view = searchWordsView(report, propertyName, periodKey)
  return (
    <CheckInSection title={TITLE} icon={ICON} answer={view.answer} hint={view.monthLine}>
      <div className="flex flex-col gap-3 py-2">
        {view.empty ? (
          <p className="text-sm text-muted-foreground">
            Google sent no search words for {view.monthLabel}. Small profiles often get
            none: Google lists a search only once it was made enough times.
          </p>
        ) : (
          <>
            <BandDisclosure label="See the top words" phoneOnly>
              <WordList
                view={view}
                showAll={showAll}
                onToggleAll={() => setShowAll((current) => !current)}
              />
            </BandDisclosure>
          </>
        )}
        {view.notes.map((note) => (
          <p key={note} className="text-xs text-muted-foreground">
            {note}
          </p>
        ))}
        {view.empty ? null : (
          <p className="text-xs text-muted-foreground">
            When a search was made only a few times, Google shows “fewer than N” instead
            of a count.
          </p>
        )}
      </div>
    </CheckInSection>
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

function Said({ answer, children }: Readonly<{ answer: string; children?: ReactNode }>) {
  return (
    <CheckInSection title={TITLE} icon={ICON} answer={answer}>
      <div className="flex flex-col items-start gap-2 py-2 text-sm text-muted-foreground">
        {children}
      </div>
    </CheckInSection>
  )
}

/**
 * The band with its own leased read. The month is the page's when the page is
 * on a whole month Google has published; any other period reads the latest.
 */
export function GooglePerformanceSearchWordsBand({
  propertyId,
  propertyName,
  periodKey,
  month,
  comparing = true,
  serverFns,
}: Readonly<{
  propertyId: string
  propertyName: string
  /** The page's period key, to say whether the month shown is the one asked for. */
  periodKey: string
  /** `YYYY-MM` to read, or undefined for the latest month Google has. */
  month: string | undefined
  /** The Compare switch is on: the month before is read and drawn. Off: the month alone. */
  comparing?: boolean
  serverFns: GoogleSearchWordsServerFns
}>) {
  const words = useGoogleSearchWords({ propertyId, month, comparing, serverFns })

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
  if (words.report) {
    return (
      <GoogleSearchWordsBandView
        report={words.report}
        propertyName={propertyName}
        periodKey={periodKey}
      />
    )
  }
  if (words.isPending) {
    return (
      <CheckInSection title={TITLE} icon={ICON} answer="Reading last month’s searches…">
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
