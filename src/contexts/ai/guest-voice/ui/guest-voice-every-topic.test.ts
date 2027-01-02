import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { TopicRow } from '../contracts'
import { GuestVoiceEveryTopic } from './guest-voice-every-topic'
import { GuestVoiceProvider } from './guest-voice-context'
import { CHECK_IN_NEUTRAL_TOPIC, HAMPTON_READ } from './guest-voice-fixtures-check-in'
import { topicLabel } from './guest-voice-words'

if (!('everyTopic' in HAMPTON_READ) || !('everyTopic' in CHECK_IN_NEUTRAL_TOPIC))
  throw new Error('Fixtures need topic rows')
const HAMPTON_ROWS = HAMPTON_READ.everyTopic

const listed = (rows: readonly TopicRow[]) =>
  renderToStaticMarkup(
    createElement(GuestVoiceProvider, {
      value: {
        propertyId: '11111111-1111-4111-8111-111111111111',
        window: '365d',
        startLocalDate: '2025-10-02',
        endLocalDate: '2026-10-01',
        inboxSearchPermitted: true,
        onOpenDetail: () => undefined,
      },
      children: createElement(GuestVoiceEveryTopic, { rows }),
    }),
  )
const textOf = (markup: string) =>
  markup
    .replace(/<[^>]+>/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()

const unmentioned = (row: TopicRow): TopicRow => ({
  ...row,
  praiseReviews: 0,
  complaintReviews: 0,
  neutralReviews: 0,
  assessment: {
    status: 'unjudged',
    mentionedReviewCount: 0,
    happyReviewCount: 0,
    mixedReviewCount: 0,
    unhappyReviewCount: 0,
    neutralOnlyReviewCount: 0,
    happyShare: null,
  },
})

describe('the topic list', () => {
  it('lists every mentioned topic at once and leaves out the others', () => {
    const [first, ...rest] = HAMPTON_ROWS
    if (!first) throw new Error('Hampton has topics')
    const markup = listed([unmentioned(first), ...rest])
    const mentioned = rest.filter((row) => row.assessment.mentionedReviewCount > 0)

    expect(mentioned.length).toBeGreaterThan(6)
    expect(markup.match(/<li\b/gu)).toHaveLength(mentioned.length)
    for (const row of mentioned) expect(markup).toContain(`>${topicLabel(row.topic)}<`)
    expect(markup).not.toContain(`>${topicLabel(first.topic)}<`)
    expect(markup).not.toContain('Next topics')
  })

  it('counts one complaint in the singular', () => {
    const [row] = HAMPTON_ROWS
    if (!row) throw new Error('Hampton has topics')
    const text = textOf(listed([{ ...row, complaintReviews: 1, praiseReviews: 2 }]))
    expect(text).toMatch(/1 complaint with complaints .*2 praise with praise/u)
  })

  it('gives a topic with only neutral mentions its badge and no phone counts', () => {
    const neutral = CHECK_IN_NEUTRAL_TOPIC.everyTopic.filter(
      (row) => row.topic === 'communication',
    )
    const text = textOf(listed(neutral))
    expect(text).toContain('Neutral feedback')
    expect(text).not.toMatch(/0 complaints|0 praise /u)
  })

  it('is not drawn when no topic has a mention', () => {
    expect(listed(HAMPTON_ROWS.map(unmentioned))).toBe('')
  })
})
