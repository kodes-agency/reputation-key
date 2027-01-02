import type { GuestVoiceIssueGroup } from '../../guest-voice/guest-voice-v2-facts.contracts'
import { REVIEW_TOPIC_LABELS_V3 } from '#/shared/analysis/review-topic-taxonomy'
import { issueTitle, type InteractiveIssueLabel } from './guest-voice-v2-titles'
import { issueSenseKey } from './guest-voice-v2-tally'
// "In short": the page in up to three lines, from fixed sentence patterns filled with
// the analysis's own numbers (decision Q9). There is no model in it, so there is no
// wording the figures below could contradict. Each line is "Lead: rest" because the page
// sets the lead in bold (`splitLead`).
//
// The weekly check-in keeps its sentences. An interactive line is built from the issue's
// projected name and two counts alone: the reviews that name it and the assessed
// comments they are counted among. It names no cause and states no change the coverage
// does not support.
import type {
  ChangedItem,
  FixFirstItem,
  GuestVoiceChangedCard,
  GuestVoiceDisplayLabel,
  GuestVoiceInShortLine,
  GuestVoiceIssueCard,
  GuestsLoveItem,
  InShortLine,
  IssueStatistics,
} from '../../guest-voice/contracts'

function averageClause(mentionedAverage: number | null): string {
  return mentionedAverage === null
    ? ''
    : ` Those reviews average ${mentionedAverage.toFixed(1)}★.`
}

function topProblemLine(item: FixFirstItem): InShortLine {
  const cause = item.causes.at(0)
  const mostly = cause === undefined ? '' : `, most often “${cause.toLowerCase()}”`
  return {
    kind: 'fix_first',
    issueId: item.issueId,
    topic: item.topic,
    text: `${item.title} is the top problem: ${item.statistics.shareText} reviews${mostly}.${averageClause(item.statistics.mentionedAverage)}`,
  }
}

function topStrengthLine(item: GuestsLoveItem): InShortLine {
  return {
    kind: 'protect',
    issueId: item.issueId,
    topic: item.topic,
    text: `${item.title} is what customers praise most: ${item.statistics.shareText} reviews.`,
  }
}

function changeLead(
  change: ChangedItem['change'],
  polarity: ChangedItem['polarity'],
  title: string,
): string {
  const direction = change === 'rising' ? 'rising' : 'falling'
  return polarity === 'complaint'
    ? `${title} complaints are ${direction}`
    : `Praise for ${title} is ${direction}`
}

function oftenness(change: ChangedItem['change']): string {
  return change === 'rising' ? 'more often' : 'less often'
}

function changeLine(item: ChangedItem): InShortLine {
  return {
    kind: 'change',
    issueId: item.issueId,
    topic: item.topic,
    text: `${changeLead(item.change, item.polarity, item.title)}: ${item.statistics.shareText} reviews now, ${oftenness(item.change)} than in the 12 months before.`,
  }
}

/**
 * The top problem, the top strength and the first thing that moved, as far as each
 * exists. A page whose figures may still move (`comparisonProvisional`) claims no change.
 */
export function inShortLines(
  sections: Readonly<{
    fixFirst: readonly FixFirstItem[]
    guestsLove: readonly GuestsLoveItem[]
    whatChanged: readonly ChangedItem[]
  }>,
  groups: ReadonlyMap<string, GuestVoiceIssueGroup>,
): readonly InShortLine[] {
  const summaryItem = <T extends { issueId: string; title: string }>(item: T): T => {
    const group = groups.get(item.issueId)
    return group ? { ...item, title: issueTitle(group) } : item
  }
  const lines: InShortLine[] = []
  const problem = sections.fixFirst.at(0)
  const strength = sections.guestsLove.at(0)
  const change = sections.whatChanged.at(0)
  if (problem !== undefined) lines.push(topProblemLine(summaryItem(problem)))
  if (strength !== undefined) lines.push(topStrengthLine(summaryItem(strength)))
  if (change !== undefined) lines.push(changeLine(summaryItem(change)))
  return lines
}

/** "3 of 12 assessed reviews": the comments counted are the assessed ones, and say so. */
function assessedShare(statistics: IssueStatistics): string {
  return `${statistics.reviewCount} of ${statistics.textReviewCount} assessed reviews`
}

type Named = Readonly<{
  issueId: string
  topic: GuestVoiceIssueCard['topic']
  label: GuestVoiceDisplayLabel
}>

/** The issue's projected name, never a cause; the fixed topic if it has none. */
function named(
  labels: ReadonlyMap<string, InteractiveIssueLabel>,
  card: Pick<GuestVoiceIssueCard, 'issueId' | 'topic'>,
  sense: 'complaint' | 'praise',
): Named {
  return {
    issueId: card.issueId,
    topic: card.topic,
    label: labels.get(issueSenseKey(card.issueId, sense))?.name ?? {
      text: REVIEW_TOPIC_LABELS_V3[card.topic],
      source: 'automatic',
    },
  }
}

function interactiveLine(
  kind: GuestVoiceInShortLine['kind'],
  name: Named,
  text: string,
): GuestVoiceInShortLine {
  return { kind, issueId: name.issueId, topic: name.topic, label: name.label, text }
}

/**
 * The interactive "In short": the same three lines from the projected cards. A change
 * line needs `comparisonSupported` (both periods fully assessed) as well as a card.
 */
export function interactiveInShortLines(
  claims: Readonly<{
    fixFirst: readonly GuestVoiceIssueCard[]
    guestsLove: readonly GuestVoiceIssueCard[]
    whatChanged: readonly GuestVoiceChangedCard[]
  }>,
  labels: ReadonlyMap<string, InteractiveIssueLabel>,
  comparisonSupported: boolean,
): readonly GuestVoiceInShortLine[] {
  const lines: GuestVoiceInShortLine[] = []
  const problem = claims.fixFirst.at(0)
  const strength = claims.guestsLove.at(0)
  const change = comparisonSupported ? claims.whatChanged.at(0) : undefined
  if (problem !== undefined) {
    const name = named(labels, problem, 'complaint')
    lines.push(
      interactiveLine(
        'fix_first',
        name,
        `${name.label.text} is the top problem: ${assessedShare(problem.statistics)}.`,
      ),
    )
  }
  if (strength !== undefined) {
    const name = named(labels, strength, 'praise')
    lines.push(
      interactiveLine(
        'protect',
        name,
        `${name.label.text} is what customers praise most: ${assessedShare(strength.statistics)}.`,
      ),
    )
  }
  if (change !== undefined) {
    const name = named(labels, change, change.polarity)
    lines.push(
      interactiveLine(
        'change',
        name,
        `${changeLead(change.change, change.polarity, name.label.text)}: ${assessedShare(change.statistics)} now, ${oftenness(change.change)} than in the 12 months before.`,
      ),
    )
  }
  return lines
}
