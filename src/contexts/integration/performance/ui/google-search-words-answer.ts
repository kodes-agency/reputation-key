// The plain answer the search words band gives. A figure is people for one phrase in one month,
// so a sum is "people counted": someone who typed two phrases is in both. A
// phrase Google lists as "fewer than N" is a bound, never added into a total,
// so a share is claimed only when it holds with every hidden phrase at its
// worst case.
import { formatNumber } from '#/shared/format/format'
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
  threshold === null ? 'too few to list' : `fewer than ${formatNumber(threshold)}`

/** "fewer than 15 people each", or just "too few to list" when no row says how few. */
export const smallEachText = (threshold: number | null): string =>
  threshold === null
    ? 'too few to list'
    : `fewer than ${formatNumber(threshold)} people each`

/** "1,204 phrases": a count with thousands separated, which `plural` does not do. */
export const phrasesText = (count: number): string =>
  `${formatNumber(count)} ${count === 1 ? 'phrase' : 'phrases'}`

const percent = (share: number): string => `${Math.round(share * 100)}%`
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

/** The groups other than your name, biggest first; a named group wins a tie. */
const topOthers = (month: MonthGroups): readonly SearchGroup[] =>
  (['area', 'want', 'kind', 'other'] as const)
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

/**
 * The sentence about those who did not use the name; none when nobody is counted
 * there. `whom` is "those" only right after a sentence about them.
 */
function othersSentence(month: MonthGroups, whom: 'those' | 'the others'): string {
  const ranked = topOthers(month)
  const top = ranked[0]
  if (!top || top.sum === 0) return ''
  const subject = holdsMostOfOthers(month, top)
    ? `Most of ${whom}`
    : `The biggest group of ${whom}`
  if (top.id !== 'other') return ` ${subject} ${leadWords(top)}.`
  const named = ranked.find((group) => group.id !== 'other')
  const namedShare = named ? named.sum / month.countedSum : 0
  // A share that would print as 0% says nobody, beside a row that counts them.
  const also =
    named && Math.round(namedShare * 100) >= 1
      ? `; ${percent(namedShare)} of all ${formatNumber(month.countedSum)} ${leadWords(named)}`
      : ''
  return ` ${subject} searched for something else${also}.`
}

function peopleAnswer(month: MonthGroups): SearchWordsAnswer {
  const counted = `Of the ${formatNumber(month.countedSum)} people counted`
  const nameShare = month.groups.name.sum / month.countedSum
  const [low, high] = shareBounds(month, 'name')
  if (high < 0.5) {
    const next = othersSentence(month, 'those')
    return {
      answer: 'Most found you without your name',
      hint: `${counted}, ${percent(1 - nameShare)} don’t seem to use your name.${next}`,
    }
  }
  const next = othersSentence(month, 'the others')
  if (low > 0.5) {
    return {
      answer: 'Most used your name',
      hint: `${counted}, ${percent(nameShare)} seem to use your name: people who already knew you.${next}`,
    }
  }
  return {
    answer: `Google counted people for ${phrasesText(month.counted)}${month.hidden > 0 ? `; ${formatNumber(month.hidden)} more ${month.hidden === 1 ? 'was' : 'were'} too small to list` : ''}`,
    hint: `${counted}, ${percent(nameShare)} seem to use your name. With the small phrases added, it is between ${percent(low)} and ${percent(high)}, so there is no “most” to claim.${next}`,
  }
}

function phrasesAnswer(month: MonthGroups): SearchWordsAnswer {
  const lead = GROUP_IDS.map((id) => month.groups[id]).sort(
    (a, b) => b.weight - a.weight,
  )[0]
  const most = lead !== undefined && lead.weight / month.weight > 0.5
  const people = ` Of the ${formatNumber(month.countedSum)} people counted, ${formatNumber(month.groups.name.sum)} seem to use your name.`
  if (month.counted === 0) {
    const counts = `${phrasesText(month.phrases)} so far, ${month.threshold === null ? 'each too small to list' : `each searched by fewer than ${formatNumber(month.threshold)} people`}, so there are no counts yet.`
    return {
      answer: 'Google is starting to list your searches',
      hint: lead ? `${counts} ${leadClause(lead.id, most, false)}.` : counts,
    }
  }
  const counts = `Google gave a count for only ${phrasesText(month.counted)}; ${formatNumber(month.hidden)} more had ${smallEachText(month.threshold)}. So the groups count phrases, not people.${people}`
  return {
    answer: lead
      ? leadClause(lead.id, most, true)
      : `Google counted ${phrasesText(month.counted)}`,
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
