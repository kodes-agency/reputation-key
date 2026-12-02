// What the "What did they search for?" band says, worked out from one search
// words report: the plain answer, one bar split into groups, one line per group,
// the changes when comparing, and the lines about which month it is. Pure, so
// the words can be tested without a page. Grouping is chart composition in the
// browser (ADR 0050 §3): worked out from rows already fetched, kept nowhere.
import { addLocalDays } from '#/shared/domain/local-days'
import type { GooglePerformanceChangeV2 } from '#/shared/google-contracts/google-performance-report-contract'
import type { BusinessFamily } from '#/shared/google-contracts/google-business-family'
import type { PropertyGoogleSearchWordsReportV1 } from '#/shared/google-contracts/google-search-words-contract'
import { formatMonthYear, formatNumber } from '#/shared/format/format'
import {
  coverageLine,
  fewerThanText,
  searchWordsAnswer,
} from './google-search-words-answer'
import {
  changeOf,
  comparisonFigures,
  movedMost,
  newSearches,
  pairChange,
  type ComparisonMonth,
} from './google-search-words-change'
import {
  createSearchClassifier,
  groupMonth,
  GROUP_IDS,
  type GroupId,
  type MonthGroups,
  type SearchGroup,
} from './google-search-words-groups'
import { searchList, type SearchListGroup } from './google-search-words-list'
import { pairRows } from '#/shared/domain/period/paired-columns'

const MONTH_PATTERN = /^[0-9]{4}-(0[1-9]|1[0-2])$/
/** Google adds a month's search words up to this many days into the next month. */
const GOOGLE_LAG_DAYS = 5

/** "March 2026" for `2026-03`; the raw text when it is not a month. */
export function searchWordsMonthLabel(month: string): string {
  if (!MONTH_PATTERN.test(month)) return month
  return formatMonthYear(`${month}-01T00:00:00.000Z`, 'UTC') ?? month
}

const monthName = (month: string): string =>
  searchWordsMonthLabel(month).split(' ')[0] ?? month

/** `2026-01` shifted by `delta` calendar months. */
function shiftSearchWordsMonth(month: string, delta: number): string {
  const index = Number(month.slice(0, 4)) * 12 + (Number(month.slice(5, 7)) - 1) + delta
  return `${String(Math.floor(index / 12)).padStart(4, '0')}-${String((index % 12) + 1).padStart(2, '0')}`
}

/**
 * The month to ask Google for: the page's own when it is a whole month already
 * behind the Property's today, otherwise none (the latest Google has).
 * `confirmedThrough` is a local date, the day before today, so on the 1st it is
 * still last month's last day and the month just ended is already asked for.
 */
export function searchWordsMonthFor(
  periodKey: string,
  confirmedThrough: string,
): string | undefined {
  const todayMonth = addLocalDays(confirmedThrough, 1).slice(0, 7)
  return MONTH_PATTERN.test(periodKey) && periodKey < todayMonth ? periodKey : undefined
}

/**
 * The month the band compares with when the page compares two whole months
 * (decision 7, 2026-12-02): the page's compared month, so the words and the daily
 * figures answer the same pair. Otherwise none, and the band reads the month
 * before, naming both months in its header.
 */
export function searchWordsCompareMonthFor(
  periodKey: string,
  compareMonth: string | null,
  confirmedThrough: string,
): string | undefined {
  if (searchWordsMonthFor(periodKey, confirmedThrough) === undefined) return undefined
  return compareMonth !== null && MONTH_PATTERN.test(compareMonth)
    ? compareMonth
    : undefined
}

/** Where the Property's local day stands against Google's lag, for "not in yet". */
type MonthClock = Readonly<{ lastMonth: string; withinLag: boolean }>

function monthClock(confirmedThrough: string): MonthClock {
  const today = addLocalDays(confirmedThrough, 1)
  return {
    lastMonth: shiftSearchWordsMonth(today.slice(0, 7), -1),
    withinLag: Number(today.slice(8, 10)) <= GOOGLE_LAG_DAYS,
  }
}

export type SearchWordsInput = Readonly<{
  report: PropertyGoogleSearchWordsReportV1
  propertyName: string
  /** Town, region and postal code words from the Property's address. */
  areaTerms: readonly string[]
  family: BusinessFamily | null
  /** The page's period key (`2026-03` for a month, else a preset). */
  periodKey: string
  /** The local date the day before today (the page's `confirmedThroughLocalDate`). */
  confirmedThrough: string
}>

export type GroupLine = Readonly<{
  id: GroupId
  label: string
  /** Examples for name, area and specific; a plain description for the other two. */
  line: string
  /** People ("1,204") or phrases ("14"), and the unit under it for phrases. */
  value: string
  unit: string | null
  /** "39% of counted" (people) or "41% of phrases"; empty when no share is claimed or the bars count matched phrases. */
  share: string
  /** The compared figure on the same matched phrases, "229 in Sep"; null when no month is drawn. */
  was: string | null
  /** The paired bars on one zero-based scale shared by every group: 0 to 1 of the track. */
  bars: Readonly<{ shown: number; compared: number | null }>
  /** Spoken text for the bars: "Your name: 251 in October 2026, 229 in September 2026". */
  barWords: string
  change:
    | Readonly<{ kind: 'change'; change: GooglePerformanceChangeV2 }>
    | Readonly<{ kind: 'none'; text: string }>
    | null
}>

export type NewsLine = Readonly<{
  title: string
  items: readonly Readonly<{ keyword: string; figure: string }>[]
}>

export type SwitchPeriod = Readonly<{ month: string; label: string }>

export type SearchWordsView =
  | Readonly<{
      kind: 'not_in_yet'
      answer: string
      hint: string
      switchTo: SwitchPeriod
    }>
  | Readonly<{ kind: 'empty'; answer: string; hint: string; monthLine: string }>
  | Readonly<{
      kind: 'groups'
      answer: string
      hint: string
      monthLine: string
      /** Said when the page is on a preset and the newest month is not in yet. */
      early: Readonly<{ text: string; switchTo: SwitchPeriod }> | null
      /** The line above the bars: what they count. */
      caption: string
      /** The compared month named for a change, "September" ("September 2025" across years); empty when none is read. */
      comparedName: string
      /** "October against September", the header chip; null when no pair of months is drawn. */
      pairLabel: string | null
      /** The key's two chips: the shown month, then the compared one (null when not drawn). */
      key: Readonly<{ shown: string; compared: string | null }>
      groups: readonly GroupLine[]
      /** One line about the comparison: a note, or a total with its change. */
      compare: Readonly<{ lead: string; change: GooglePerformanceChangeV2 | null }> | null
      /** Said when the month before was cut at the cap, so "new" can only mean "not in its first N". */
      comparisonCut: string | null
      /** Why changes use only some phrases; null when none is drawn. */
      changesNote: string | null
      news: readonly NewsLine[]
      coverage: string
      list: readonly SearchListGroup[]
    }>

export const SEARCH_GROUP_LABEL: Readonly<Record<GroupId, string>> = {
  name: 'Your name',
  area: 'Your area',
  want: 'Something specific',
  kind: 'Kind of place',
  other: 'Other',
}

const percent = (share: number): string => `${Math.round(share * 100)}%`

function describeGroup(id: GroupId, hasKinds: boolean): string {
  switch (id) {
    case 'name':
      return 'Used your name, or something close to it'
    case 'area':
      return hasKinds
        ? 'Named your town or area, or “near me” with a kind of place'
        : 'Named your town or area'
    case 'want':
      return 'Asked for something: pets, the water, an event…'
    case 'kind':
      return 'Asked for a kind of place, with no town named'
    case 'other':
      return 'Other places’ names and the rest'
  }
}

const EXAMPLES_SHOWN = 2
const WANTS_SHOWN = 3

/**
 * Kind of place and Other show a description, never example phrases: their
 * examples are often another business's name or something unrelated.
 */
function lineOf(group: SearchGroup, hasKinds: boolean): string {
  if (group.id === 'kind' || group.id === 'other')
    return describeGroup(group.id, hasKinds)
  const examples =
    group.id === 'want'
      ? group.wants.slice(0, WANTS_SHOWN).join(', ')
      : group.rows
          .slice(0, EXAMPLES_SHOWN)
          .map((row) => row.keyword)
          .join(' · ')
  return examples || 'none this month'
}

type Pair = ReturnType<typeof pairChange>

type LineBase = Readonly<{
  line: Omit<GroupLine, 'bars'>
  shown: number
  compared: number | null
}>

function groupLines(
  now: MonthGroups,
  pair: Pair | null,
  cutAt: number | null,
  hasKinds: boolean,
  earlier: MonthGroups | null,
  names: Readonly<{ shown: string; compared: string; comparedShort: string }>,
): readonly GroupLine[] {
  const people = now.mode === 'people'
  const bases: readonly LineBase[] = GROUP_IDS.filter(
    (id) =>
      id === 'other' ||
      now.groups[id].rows.length > 0 ||
      (earlier?.groups[id].rows.length ?? 0) > 0,
  ).map((id) => {
    const group = now.groups[id]
    const total = pair?.byGroup[id]
    // With a month drawn, the bar and its number count the same matched phrases.
    const shown = total ? total.now : people ? group.sum : group.rows.length
    const compared = total ? total.was : null
    const phrases = group.rows.length
    const entry: LineBase['line'] = {
      id,
      label: SEARCH_GROUP_LABEL[id],
      line: lineOf(group, hasKinds),
      value: formatNumber(shown),
      unit: people ? null : phrases === 1 ? 'phrase' : 'phrases',
      share:
        pair !== null || cutAt !== null || now.weight === 0
          ? ''
          : `${percent(group.weight / now.weight)} ${people ? 'of counted' : 'of phrases'}`,
      was:
        compared === null ? null : `${formatNumber(compared)} in ${names.comparedShort}`,
      barWords:
        compared === null
          ? `${SEARCH_GROUP_LABEL[id]}: ${formatNumber(shown)}`
          : `${SEARCH_GROUP_LABEL[id]}: ${formatNumber(shown)} in ${names.shown}, ${formatNumber(compared)} in ${names.compared}`,
      change: total
        ? total.searches > 0
          ? { kind: 'change' as const, change: changeOf(total.now, total.was) }
          : { kind: 'none' as const, text: 'no phrase counted both months' }
        : null,
    }
    return { line: entry, shown, compared }
  })
  const shares = pairRows(bases)
  return bases.map(({ line }, index) => ({
    ...line,
    bars: {
      shown: shares[index]?.shownShare ?? 0,
      compared: shares[index]?.comparedShare ?? null,
    },
  }))
}

type Compare = Extract<SearchWordsView, { kind: 'groups' }>['compare']

function compareLine(
  report: PropertyGoogleSearchWordsReportV1,
  now: MonthGroups,
  before: ComparisonMonth | null,
  pair: Pair | null,
  cutAt: number | null,
): Compare {
  const previous =
    report.comparisonMonth === null ? '' : monthName(report.comparisonMonth)
  if (report.comparison === 'no_figures') {
    return {
      lead: `Google has no search words for ${searchWordsMonthLabel(report.comparisonMonth ?? '')}, so there is nothing to compare with.`,
      change: null,
    }
  }
  if (report.comparison === 'unavailable') {
    return {
      lead: `${searchWordsMonthLabel(report.comparisonMonth ?? '')} could not be read just now, so there is no comparison.`,
      change: null,
    }
  }
  if (before === null) return null
  if (cutAt !== null) {
    return {
      lead: `This month's list was cut at ${formatNumber(cutAt)} phrases, so a comparison with ${previous} would be unfair.`,
      change: null,
    }
  }
  if (now.mode === 'people') {
    const total = pair?.total
    if (!total || total.searches === 0) {
      return {
        lead: `No phrase was counted in both months, so there is nothing fair to compare.`,
        change: null,
      }
    }
    return {
      lead: `On the ${total.searches} phrases counted in both months: ${formatNumber(total.now)} people now against ${formatNumber(total.was)} in ${previous}:`,
      change: changeOf(total.now, total.was),
    }
  }
  if (before.cut) {
    return {
      lead: `${previous}'s list was cut at ${formatNumber(before.groups.phrases)} phrases, so a comparison of how many were listed would be unfair.`,
      change: null,
    }
  }
  return {
    lead: `${formatNumber(now.phrases)} phrases listed against ${formatNumber(before.groups.phrases)} in ${previous}:`,
    change: changeOf(now.phrases, before.groups.phrases),
  }
}

function comparisonCutNote(
  report: PropertyGoogleSearchWordsReportV1,
  before: ComparisonMonth,
): string {
  const count = formatNumber(before.groups.phrases)
  return `${monthName(report.comparisonMonth ?? '')}'s list was cut at ${count} phrases, so “new” means “not in its first ${count}”.`
}

function newsLines(
  report: PropertyGoogleSearchWordsReportV1,
  now: MonthGroups,
  before: ComparisonMonth,
): readonly NewsLine[] {
  const fresh = newSearches(now, before)
  const moved = movedMost(now, before.groups)
  const month = monthName(report.month)
  const previous = monthName(report.comparisonMonth ?? '')
  const cutCount = formatNumber(before.groups.phrases)
  const short = previous.slice(0, 3)
  const wasWords = (was: 'new' | 'not_in_first' | 'below'): string =>
    was === 'below'
      ? `${fewerThanText(before.groups.threshold ?? now.threshold).replace(/^fewer than /u, 'under ')} in ${short}`
      : was === 'new'
        ? 'new'
        : `not in the first ${cutCount} in ${short}`
  const isBelow = (item: (typeof fresh)[number]): boolean => item.was === 'below'
  const arrivals = fresh.filter((item) => !isBelow(item))
  const risen = fresh.filter(isBelow)
  const figureOf = (item: (typeof fresh)[number]): string =>
    `${formatNumber(item.value)} · ${wasWords(item.was)}`
  return [
    ...(arrivals.length > 0
      ? [
          {
            title: before.cut
              ? `New in ${month}, not in ${previous}'s first ${cutCount}`
              : `New in ${month}`,
            items: arrivals.map((item) => ({
              keyword: item.keyword,
              figure: figureOf(item),
            })),
          },
        ]
      : []),
    ...(risen.length > 0
      ? [
          {
            title: 'Was under the line',
            items: risen.map((item) => ({
              keyword: item.keyword,
              figure: figureOf(item),
            })),
          },
        ]
      : []),
    ...(moved.length > 0
      ? [
          {
            title: 'Moved most',
            items: moved.map((item) => ({
              keyword: item.keyword,
              figure: `${formatNumber(item.now)} · ${formatNumber(item.was)} in ${short}`,
            })),
          },
        ]
      : []),
  ]
}

const switchTo = (month: string): SwitchPeriod => ({
  month,
  label: searchWordsMonthLabel(month),
})

/** The page period's line: a month asked for says only that Google sends them monthly. */
const monthLineOf = (month: string, periodKey: string): string =>
  periodKey === month
    ? `${searchWordsMonthLabel(month)}. Google sends search words once a month.`
    : `${searchWordsMonthLabel(month)}. Google sends search words once a month, whatever the period.`

function nothingListed(
  report: PropertyGoogleSearchWordsReportV1,
  input: SearchWordsInput,
): SearchWordsView {
  const { lastMonth, withinLag } = monthClock(input.confirmedThrough)
  if (report.month === lastMonth && withinLag) {
    const previous = shiftSearchWordsMonth(report.month, -1)
    return {
      kind: 'not_in_yet',
      answer: `${monthName(report.month)}'s search words aren't in from Google yet (up to ${GOOGLE_LAG_DAYS} days)`,
      hint: `Nothing is wrong with your profile. Google adds a month's search words a few days into the next one.`,
      switchTo: switchTo(previous),
    }
  }
  return {
    kind: 'empty',
    answer: `Google listed no search words for ${searchWordsMonthLabel(report.month)}`,
    hint: 'Google lists a search only once enough people make it. New and quiet profiles often have none for a while.',
    monthLine: monthLineOf(report.month, input.periodKey),
  }
}

/** The page is on a preset and Google's newest month is not in yet, so the band shows the one before. */
function earlyNote(
  report: PropertyGoogleSearchWordsReportV1,
  input: SearchWordsInput,
): Extract<SearchWordsView, { kind: 'groups' }>['early'] {
  const { lastMonth, withinLag } = monthClock(input.confirmedThrough)
  if (input.periodKey === report.month || report.month >= lastMonth || !withinLag)
    return null
  return {
    text: `${monthName(lastMonth)}'s search words aren't in from Google yet (up to ${GOOGLE_LAG_DAYS} days).`,
    switchTo: switchTo(report.month),
  }
}

type GroupsView = Extract<SearchWordsView, { kind: 'groups' }>

/** The line above the bar: what the bar counts. */
function captionOf(
  label: string,
  now: MonthGroups,
  cutAt: number | null,
  pair: Pair | null,
): string {
  const what =
    cutAt !== null
      ? `the first ${formatNumber(cutAt)} phrases Google sent, by what people typed`
      : pair !== null && pair.total.searches > 0
        ? `people on the ${pair.total.searches} phrases counted in both months, by what they typed. A person who typed two phrases is in both.`
        : now.mode === 'people'
          ? 'people Google counted, by what they typed. A person who typed two phrases is in both.'
          : 'every phrase Google listed, by what people typed'
  return `${label} · ${what}`
}

function comparedNameOf(report: PropertyGoogleSearchWordsReportV1): string {
  const compared = report.comparisonMonth ?? ''
  return report.month.slice(0, 4) === compared.slice(0, 4)
    ? monthName(compared)
    : searchWordsMonthLabel(compared)
}

/** "October against September"; the year joins a month only when the two years differ. */
function pairLabelOf(report: PropertyGoogleSearchWordsReportV1): string | null {
  if (report.comparisonMonth === null) return null
  const sameYear = report.month.slice(0, 4) === report.comparisonMonth.slice(0, 4)
  const name = (month: string): string =>
    sameYear ? monthName(month) : searchWordsMonthLabel(month)
  return `${name(report.month)} against ${name(report.comparisonMonth)}`
}

type ComparisonParts = Readonly<{
  pair: Pair | null
  fields: Pick<
    GroupsView,
    'pairLabel' | 'compare' | 'comparisonCut' | 'changesNote' | 'news' | 'list'
  >
}>

/** Everything the month before adds: its bar, the changes, what is new, the "was" in the list. */
function comparisonParts(
  report: PropertyGoogleSearchWordsReportV1,
  now: MonthGroups,
  before: ComparisonMonth | null,
  cutAt: number | null,
): ComparisonParts {
  const comparable = before !== null && cutAt === null
  const pair = comparable && now.mode === 'people' ? pairChange(now, before.groups) : null
  return {
    pair,
    fields: {
      pairLabel: pair && pair.total.searches > 0 ? pairLabelOf(report) : null,
      compare:
        report.comparison === 'off'
          ? null
          : compareLine(report, now, before, pair, cutAt),
      comparisonCut: comparable && before.cut ? comparisonCutNote(report, before) : null,
      changesNote:
        pair && pair.total.searches > 0
          ? `Bars, numbers and changes use only the ${pair.total.searches} phrases counted in both months, so a phrase that slipped below the line doesn't pull a group down.`
          : null,
      news: comparable ? newsLines(report, now, before) : [],
      list: searchList(
        now,
        comparable ? before : null,
        monthName(report.comparisonMonth ?? '').slice(0, 3),
      ),
    },
  }
}

export function searchWordsView(input: SearchWordsInput): SearchWordsView {
  const { report } = input
  if (report.rows.length === 0) return nothingListed(report, input)
  const classify = createSearchClassifier({
    propertyName: input.propertyName,
    areaTerms: input.areaTerms,
    family: input.family,
  })
  const now = groupMonth(report.rows, classify)
  const cutAt = report.truncated ? report.rows.length : null
  const drawn = report.comparison === 'available' || report.comparison === 'partial'
  const before: ComparisonMonth | null = drawn
    ? {
        groups: groupMonth(comparisonFigures(report), classify, now.mode),
        cut: report.comparison === 'partial',
      }
    : null
  const { pair, fields } = comparisonParts(report, now, before, cutAt)
  const { answer, hint } = searchWordsAnswer(now, cutAt)
  const month = searchWordsMonthLabel(report.month)
  return {
    kind: 'groups',
    answer,
    hint,
    monthLine: monthLineOf(report.month, input.periodKey),
    early: earlyNote(report, input),
    caption: captionOf(month, now, cutAt, pair),
    comparedName: report.comparisonMonth === null ? '' : comparedNameOf(report),
    key: {
      shown: month,
      compared:
        pair && pair.total.searches > 0 && report.comparisonMonth !== null
          ? searchWordsMonthLabel(report.comparisonMonth)
          : null,
    },
    groups: groupLines(now, pair, cutAt, input.family !== null, before?.groups ?? null, {
      shown: month,
      compared: searchWordsMonthLabel(report.comparisonMonth ?? ''),
      comparedShort: monthName(report.comparisonMonth ?? '').slice(0, 3),
    }),
    coverage: coverageLine(now, cutAt),
    ...fields,
  }
}
