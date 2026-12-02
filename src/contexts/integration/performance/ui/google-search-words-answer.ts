// The plain answer the search words band gives, and the line that says how
// much of the list it covers. A figure is people for one phrase in one month,
// so a sum is "people counted": someone who typed two phrases is in both. A
// phrase Google lists as "fewer than N" is a bound, never added into a total,
// so a share is claimed only when it holds with every hidden phrase at its
// worst case.
import { formatNumber, plural } from '#/shared/format/format'
import {
  GROUP_IDS,
  shareBounds,
  type GroupId,
  type MonthGroups,
  type SearchGroup,
} from './google-search-words-groups'

export type SearchWordsAnswer = Readonly<{ answer: string; hint: string }>

/** "fewer than 15", with N read off the rows, or a plain fallback when no row carries one. */
export const fewerThanText = (threshold: number | null): string =>
  threshold === null ? 'too few to count' : `fewer than ${formatNumber(threshold)}`

const percent = (share: number): string => `${Math.round(share * 100)}%`
/** A round figure above `share`, for "stays under". */
const roundUpTo5 = (share: number): number =>
  Math.min(100, Math.floor(share * 20) * 5 + 5)
/** A round figure below `share`, for "stays over". */
const roundDownTo5 = (share: number): number => Math.max(0, Math.ceil(share * 20) * 5 - 5)

const listWords = (words: readonly string[]): string =>
  words.length <= 1
    ? words.join('')
    : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`

const GROUP_VERB: Readonly<Record<Exclude<GroupId, 'other'>, string>> = {
  name: 'used your name',
  area: 'named your area',
  want: 'asked for something specific',
  kind: 'asked for a kind of place',
}

/** "Most phrases used your name", "The biggest group is something else". */
function leadClause(id: GroupId, most: boolean, ofPhrases: boolean): string {
  const subject = most
    ? ofPhrases
      ? 'Most phrases'
      : 'Most'
    : ofPhrases
      ? 'The biggest group of phrases'
      : 'The biggest group'
  if (id === 'other') return `${subject} ${most ? 'are' : 'is'} something else`
  return `${subject} ${GROUP_VERB[id]}`
}

const TOP_WORDS_SHOWN = 3

function leadWords(group: SearchGroup): string {
  if (group.id === 'area') return 'named your area'
  if (group.id === 'want') {
    return `asked for something specific: ${listWords(group.wants.slice(0, TOP_WORDS_SHOWN))}`
  }
  return 'asked for a kind of place'
}

/** The groups other than your name and Other, biggest first. */
const topOthers = (month: MonthGroups): readonly SearchGroup[] =>
  (['area', 'want', 'kind'] as const)
    .map((id) => month.groups[id])
    .sort((a, b) => b.weight - a.weight)

/**
 * Does the biggest group hold most of the people who did not use the name, even
 * with every hidden phrase of the other groups at its worst case?
 */
function holdsMostOfOthers(month: MonthGroups, group: SearchGroup): boolean {
  const worst = month.threshold === null ? 0 : month.threshold - 1
  const name = month.groups.name
  const ownHidden = group.rows.length - group.counted
  const otherHidden = month.hidden - (name.rows.length - name.counted) - ownHidden
  const low =
    (group.sum + ownHidden) /
    (month.countedSum - name.sum + ownHidden + otherHidden * worst)
  return low > 0.5
}

function peopleAnswer(month: MonthGroups): SearchWordsAnswer {
  const counted = formatNumber(month.countedSum)
  const nameShare = month.groups.name.sum / month.countedSum
  const [low, high] = shareBounds(month, 'name')
  const top = topOthers(month)[0]
  const next =
    top && top.sum > 0
      ? ` ${holdsMostOfOthers(month, top) ? 'Most of those' : 'The biggest group of those'} ${leadWords(top)}.`
      : ''
  const small =
    month.hidden > 0
      ? ` ${plural(month.hidden, 'more phrase was', 'more phrases were')} too small to list.`
      : ''
  if (high < 0.5) {
    return {
      answer: 'Most found you without your name',
      hint: `Of the ${counted} people Google counted, ${percent(1 - nameShare)} don’t seem to use your name.${small} Even at their most, your name stays under ${roundUpTo5(high)}%.${next}`,
    }
  }
  if (low > 0.5) {
    return {
      answer: 'Most used your name',
      hint: `Of the ${counted} people Google counted, ${percent(nameShare)} seem to use your name: people who already knew you.${small} Even at their least, your name stays over ${roundDownTo5(low)}%.${next}`,
    }
  }
  return {
    answer: `Google counted ${counted} people${month.hidden > 0 ? `; ${plural(month.hidden, 'more phrase was', 'more phrases were')} too small to list` : ''}`,
    hint: `Of the people counted, ${percent(nameShare)} seem to use your name. The small phrases could move that anywhere from ${percent(low)} to ${percent(high)}, so there is no “most” to claim.${next}`,
  }
}

function phrasesAnswer(month: MonthGroups): SearchWordsAnswer {
  const lead = GROUP_IDS.map((id) => month.groups[id]).sort(
    (a, b) => b.weight - a.weight,
  )[0]
  const most = lead !== undefined && lead.weight / month.weight >= 0.5
  const people = ` Of the ${formatNumber(month.countedSum)} people Google did count, ${formatNumber(month.groups.name.sum)} seem to use your name.`
  if (month.counted === 0) {
    const counts = `${plural(month.phrases, 'phrase')} so far, each searched by ${fewerThanText(month.threshold)} people, so there are no counts yet.`
    return {
      answer: 'Google is starting to list your searches',
      hint: lead ? `${counts} ${leadClause(lead.id, most, false)}.` : counts,
    }
  }
  const counts = `Google gave a count for only ${plural(month.counted, 'phrase')}; ${month.hidden} more had ${fewerThanText(month.threshold)} people each. So the groups count phrases, not people.${people}`
  return {
    answer: lead
      ? leadClause(lead.id, most, true)
      : `Google counted ${plural(month.counted, 'phrase')}`,
    hint: counts,
  }
}

/**
 * The answer for a month with at least one phrase. `cutAt` is how many phrases
 * RepKey read when the list was cut at the cap, otherwise null: a cut list says
 * only that, and makes no claim about shares.
 */
export function searchWordsAnswer(
  month: MonthGroups,
  cutAt: number | null,
): SearchWordsAnswer {
  if (cutAt !== null) {
    return {
      answer: `RepKey read the first ${formatNumber(cutAt)} phrases Google sent`,
      hint: 'Google has more, and does not say in what order it lists them, so a share of the whole would be a guess. Here is what those phrases hold, with no shares.',
    }
  }
  return month.mode === 'people' ? peopleAnswer(month) : phrasesAnswer(month)
}

/** The line that says how much of the list the answer covers. */
export function coverageLine(month: MonthGroups, cutAt: number | null): string {
  if (cutAt !== null) {
    return `RepKey read the first ${formatNumber(cutAt)} phrases Google sent. Google has more and does not publish its order, so large phrases may be missing.`
  }
  const hidden =
    month.hidden > 0
      ? ` ${formatNumber(month.hidden)} more ${month.hidden === 1 ? 'phrase' : 'phrases'} had ${fewerThanText(month.threshold)} people each.`
      : ''
  if (month.mode === 'people') {
    return `Google counted people for ${plural(month.counted, 'phrase')}, ${formatNumber(month.countedSum)} in all; someone who typed two is in both.${hidden}`
  }
  return `Google gave a count for ${plural(month.counted, 'phrase')} and listed ${formatNumber(month.hidden)} more with ${fewerThanText(month.threshold)} people each.`
}
