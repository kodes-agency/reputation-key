import { expect, it } from 'vitest'
import { assembleGuestVoiceV2, projectGuestVoiceClaims } from './guest-voice-v2-build'
import {
  ISSUE,
  groups,
  input,
  interactivePeriod,
  mention,
  review,
} from '../../guest-voice/guest-voice-v2.test-fixtures'

it('uses the thing-only name in the page and Overview summary without repeating the cause', () => {
  const current = [review(1), review(2), review(3)]
  const read = assembleGuestVoiceV2(input(current)).read
  expect(read.fixFirst[0]?.title).toBe('Room — musty smell')
  expect(read.inShort[0]?.text).toBe(
    'Room is the top problem: 3 of 3 reviews, most often “musty smell”. Those reviews average 2.0★.',
  )
})
it('uses thing-only praise names and preserves manager names in summaries', () => {
  const current = [1, 2, 3].map((n) =>
    review(n, { mentions: [mention({ polarity: 'positive', cause: 'comfortable' })] }),
  )
  expect(assembleGuestVoiceV2(input(current)).read.inShort[0]?.text).toBe(
    'Room is what customers praise most: 3 of 3 reviews.',
  )
  const renamed = new Map(
    [...groups].map(([id, g]) => [id, { ...g, displayName: 'Our ROOM' }]),
  )
  expect(
    assembleGuestVoiceV2(input(current, { groups: renamed })).read.inShort[0]?.text,
  ).toBe('Our ROOM is what customers praise most: 3 of 3 reviews.')
})

it('keeps change summaries thing-only while ranked titles include the cause', () => {
  const current = Array.from({ length: 60 }, (_, n) => review(n + 1))
  const baseline = Array.from({ length: 60 }, (_, n) =>
    review(n + 61, { localDate: '2025-12-01', mentions: [] }),
  )
  const read = assembleGuestVoiceV2(input(current, { baseline })).read
  expect(read.whatChanged[0]?.title).toBe('Room — musty smell')
  expect(read.inShort.find((line) => line.kind === 'change')?.text).toBe(
    'Room complaints are rising: 60 of 60 reviews now, more often than in the 12 months before.',
  )
})

it('counts among the assessed comments and leaves a minority cause out of the line', () => {
  // Twelve comments: three assessed, one of them naming a cause, and nine still owed.
  const twelve = interactivePeriod({
    assessed: [
      review(1, { mentions: [mention({ cause: 'dusty' })] }),
      review(2, { mentions: [mention({ cause: null })] }),
      review(3, { mentions: [mention({ cause: null })] }),
    ],
    pending: Array.from({ length: 9 }, (_, n) => review(n + 4)),
  })
  const claims = projectGuestVoiceClaims(twelve)

  expect(twelve.coverage.selected).toMatchObject({
    textReviewCount: 12,
    breakdown: { analysedTextReviewCount: 3, pendingTextReviewCount: 9 },
  })
  expect(assembleGuestVoiceV2(twelve.build).read.inShort[0]?.text).toBe(
    'Room is the top problem: 3 of 3 reviews, most often “dusty”. Those reviews average 2.0★.',
  )
  expect(claims.inShort).toEqual([
    {
      kind: 'fix_first',
      issueId: ISSUE,
      topic: 'cleanliness',
      label: { text: 'Room', source: 'automatic' },
      text: 'Room is the top problem: 3 of 3 assessed reviews.',
    },
  ])
})

it('states a change only when both periods were fully assessed', () => {
  const current = Array.from({ length: 60 }, (_, n) => review(n + 1))
  const baseline = Array.from({ length: 60 }, (_, n) =>
    review(n + 61, { localDate: '2025-12-01', mentions: [] }),
  )
  const supported = projectGuestVoiceClaims(
    interactivePeriod({ assessed: [...current, ...baseline] }),
  )
  // One selected comment will never be assessed.
  const withheld = projectGuestVoiceClaims(
    interactivePeriod({ assessed: [...current, ...baseline], excluded: [review(121)] }),
  )

  expect(supported.inShort.map((line) => line.text)).toEqual([
    'Room is the top problem: 60 of 60 assessed reviews.',
    'Room complaints are rising: 60 of 60 assessed reviews now, more often than in the 12 months before.',
  ])
  expect(withheld.inShort.map((line) => line.kind)).toEqual(['fix_first'])
  expect(JSON.stringify(withheld)).not.toMatch(/rising|falling|more often|less often/)
})

it('names the issue as its manager did, in the line and its label', () => {
  const current = [1, 2, 3].map((n) =>
    review(n, { mentions: [mention({ polarity: 'positive', cause: 'clean' })] }),
  )
  const renamed = [...groups.values()].map((g) => ({ ...g, displayName: 'Our ROOM' }))

  expect(
    projectGuestVoiceClaims(interactivePeriod({ assessed: current, groups: renamed }))
      .inShort,
  ).toEqual([
    {
      kind: 'protect',
      issueId: ISSUE,
      topic: 'cleanliness',
      label: { text: 'Our ROOM', source: 'manager' },
      text: 'Our ROOM is what customers praise most: 3 of 3 assessed reviews.',
    },
  ])
})
