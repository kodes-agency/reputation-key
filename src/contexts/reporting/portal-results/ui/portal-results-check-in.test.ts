import { describe, expect, it } from 'vitest'
import { portalLinkName, portalResultsCheckIn } from './portal-results-check-in'
import { portalResultsQuietLines } from './portal-results-quiet-lines'
import {
  RESULTS_COMPARE_OFF,
  RESULTS_HEALTHY as data,
  RESULTS_MATCHED,
  RESULTS_NOTHING_EARLIER,
  resultsCount,
  resultsEvidence,
} from './portal-results-stories-data'
import type { PortalAnalyticsData } from '#/contexts/reporting/portal-results/contracts'
const place = {
  propertyId: 'p',
  portalId: 'q',
  isLive: true,
  scansCounted: true,
  canOpenInbox: true,
}
const read = (patch: Partial<PortalAnalyticsData> = {}) =>
  portalResultsCheckIn({ ...data, ...patch }, place)
const kpis = data.kpis

describe('Are guests using it?', () => {
  it.each([
    [1, '1 customer scanned the code'],
    [3, '3 customers scanned the code'],
    [9, '9 customers scanned the code'],
    [10, 'Yes, 10 customers scanned the code'],
    [412, 'Yes, 412 customers scanned the code'],
  ])('%i scans', (n, answer) =>
    expect(read({ kpis: { ...kpis, scans: resultsCount(n, null) } }).using.answer).toBe(
      answer,
    ),
  )
  it.each([
    [443, 31, true],
    [400, -12, true],
    [412, 0, true],
  ])('compares %i with a number, grey inside ordinary ups and downs', (n, diff, noise) =>
    expect(
      read({ kpis: { ...kpis, scans: resultsCount(n, 412) } }).using.change,
    ).toMatchObject({ kind: 'count', diff, noise, label: 'vs Aug 6 – Sep 2' }),
  )
  it('gives a move well beyond ordinary ups and downs its colour', () =>
    expect(
      read({ kpis: { ...kpis, scans: resultsCount(640, 412) } }).using.change,
    ).toMatchObject({ kind: 'count', diff: 228, noise: false }))
  it('gives no change while the Compare switch is off', () =>
    expect(portalResultsCheckIn(RESULTS_COMPARE_OFF, place).using.change).toBeNull())
  it('says there are no figures for the earlier period instead of guessing', () =>
    expect(
      read({ kpis: { ...kpis, scans: resultsCount(3, null) } }).using.change,
    ).toEqual({ kind: 'note', text: 'No figures for Aug 6 – Sep 2.' }))
  it('reads the change over the days both periods have when counting began part-way', () =>
    expect(portalResultsCheckIn(RESULTS_MATCHED, place).using.change).toMatchObject({
      kind: 'count',
      diff: 56,
      label: 'vs Aug 20 – Sep 2',
      windows: 'Sep 17 – 30 against Aug 20 – Sep 2',
    }))
  it('gives no change when nothing earlier exists', () =>
    expect(portalResultsCheckIn(RESULTS_NOTHING_EARLIER, place).using.change).toBeNull())
  it('names an all-NFC code', () =>
    expect(
      read({
        kpis: { ...kpis, scans: resultsCount(1, null) },
        scanPatterns: { channels: { qr: 0, nfc: 1 }, busiest: null },
      }).using.answer,
    ).toBe('1 customer tapped the NFC tag'))
  it.each([
    [0, 'neutral'],
    [5, 'warn'],
  ])('zero scans after %i prior scans', (prior, tone) =>
    expect(
      read({
        kpis: {
          ...kpis,
          ratings: resultsCount(0, 0),
          feedback: resultsCount(0, 0),
          googleOpens: resultsCount(0, 0),
          scans: resultsCount(0, prior),
        },
      }).using,
    ).toMatchObject({ answer: 'No customers scanned in these days', tone }),
  )
  it('does not call an uncounted code zero', () =>
    expect(
      portalResultsCheckIn(data, { ...place, scansCounted: false }).using,
    ).toMatchObject({
      answer: 'We can’t count scans on this code',
      tone: 'warn',
      lines: [
        'This code is older than scan counting. Replace it on Share (it needs reprinting).',
      ],
    }))
  it('keeps an updating figure unknown', () =>
    expect(
      read({ kpis: { ...kpis, scans: { ...kpis.scans, value: null } } }).using.answer,
    ).toBe('Scans are updating'))
})
describe('Are they happy?', () => {
  it.each([
    [1, '1 customer rated their visit'],
    [3, '3 customers rated their visit'],
  ])('withholds the average for %i', (count, answer) => {
    const happy = read({
      kpis: {
        ...kpis,
        ratings: resultsCount(count, null),
        avgRating: {
          ...kpis.avgRating,
          value: null,
          evidence: resultsEvidence({ availabilityReason: 'below_minimum_sample' }),
        },
      },
    }).happy
    expect(happy.answer).toBe(answer)
    expect(happy.lines).toEqual([
      'An average shows from 5 ratings, so it can’t give one customer’s rating away.',
    ])
    expect(happy.answer).not.toContain('★')
  })
  it.each([
    [4.5, 'Yes'],
    [4.4, 'Mostly'],
    [4, 'Mostly'],
    [3, 'Mixed'],
    [2.9, 'Not really'],
  ])('verdict at %i is a status answer and is never tinted', (average, word) =>
    expect(
      read({
        kpis: { ...kpis, avgRating: { ...kpis.avgRating, value: average } },
        // Compare off: no change to tint for.
        periodView: { ...data.periodView, earlierState: 'off' },
      }).happy,
    ).toMatchObject({
      answer: `${word}. ${average.toFixed(1)}★ from 118 ratings`,
      tone: 'neutral',
    }),
  )
  it.each([
    [640, 'positive'],
    [100, 'negative'],
    [443, 'neutral'],
  ])('tints the band only when its change matters (%i scans)', (n, tone) =>
    expect(read({ kpis: { ...kpis, scans: resultsCount(n, 412) } }).using.tone).toBe(
      tone,
    ),
  )
  it('gives the change of the average in stars, grey inside ordinary ups and downs', () =>
    expect(read().happy.change).toMatchObject({
      kind: 'stars',
      diff: 0.1,
      noise: true,
      label: 'vs Aug 6 – Sep 2',
    }))
  it('gives a large move of the average its colour', () =>
    expect(
      read({
        ratingDistribution: [
          { stars: 4, count: 20 },
          { stars: 5, count: 98 },
        ],
        priorRatingDistribution: [
          { stars: 3, count: 40 },
          { stars: 4, count: 63 },
        ],
      }).happy.change,
    ).toMatchObject({ kind: 'stars', noise: false }))
  it('gives the counts only when the earlier period has too few ratings for an average', () =>
    expect(
      read({
        kpis: {
          ...kpis,
          avgRating: {
            ...kpis.avgRating,
            priorValue: null,
            priorSampleCount: 3,
          },
        },
      }).happy.change,
    ).toEqual({
      kind: 'note',
      text: '3 ratings vs Aug 6 – Sep 2: too few to compare averages.',
    }))
  it('keeps notes independent from low ratings', () => {
    expect(read().happy.lines).toEqual([
      '100 customers gave 4 or 5★.',
      '18 gave 3★ or less.',
    ])
    expect(read().notes).toBe('9 customers left a private note')
    expect(read({ kpis: { ...kpis, feedback: resultsCount(1, null) } }).notes).toBe(
      '1 customer left a private note',
    )
    expect(
      read({ kpis: { ...kpis, feedback: { ...kpis.feedback, value: null } } }).notes,
    ).toBeNull()
  })
  it('zero ratings', () =>
    expect(read({ kpis: { ...kpis, ratings: resultsCount(0, 0) } }).happy).toMatchObject({
      answer: 'No customer rated in these days',
      lines: ['Customers rate on your page after they scan.'],
    }))
  it('updating ratings', () =>
    expect(
      read({ kpis: { ...kpis, ratings: { ...kpis.ratings, value: null } } }).happy.answer,
    ).toBe('Ratings are updating'))
})
describe('Are they going on to Google?', () => {
  it.each([
    [0, 'No customer went on to Google'],
    [1, '1 customer went on to Google'],
    [64, '64 customers went on to Google'],
    [null, 'Google opens are updating'],
  ])('%s opens', (value, answer) =>
    expect(
      read({ kpis: { ...kpis, googleOpens: { ...kpis.googleOpens, value } } }).google
        .answer,
    ).toBe(answer),
  )
  it.each([
    [118, 64, 'That’s 54% of the customers who rated.'],
    [3, 1, '1 of the 3 customers who rated.'],
    [20, 10, 'That’s 50% of the customers who rated.'],
  ])('%i ratings and %i opens', (ratings, opens, line) =>
    expect(
      read({
        kpis: { ...kpis, googleOpens: resultsCount(opens, null) },
        engagementFunnel: { qualifiedScans: 200, ratings, googleOpens: opens },
      }).google.lines,
    ).toEqual([line, 'We can’t see whether they posted a review.']),
  )
  it('never shows a share over 100%', () =>
    expect(
      read({ engagementFunnel: { qualifiedScans: 200, ratings: 3, googleOpens: 64 } })
        .google.lines,
    ).toEqual(['We can’t see whether they posted a review.']))
  it('gives the change of Google opens as a count', () =>
    expect(read().google.change).toMatchObject({ kind: 'count', diff: 4 }))
})
describe('What else do they tap?', () => {
  it('keeps taps unknown while the click readings are updating', () => {
    const updating = {
      ...data.kpis.googleOpens,
      evidence: { ...data.kpis.googleOpens.evidence, state: 'updating' as const },
    }
    expect(read({ kpis: { ...data.kpis, googleOpens: updating } }).links?.answer).toBe(
      'Link taps are updating',
    )
  })
  it('can be absent', () => expect(read({ linkTaps: null }).links).toBeNull())
  it.each([
    [0, 0, 'No taps yet'],
    [1, 1, '1 tap on your links'],
    [4, 4, '4 taps on your links'],
    [5, 3, 'Mostly Menu'],
    [6, 3, 'Mostly Menu'],
    [169, 40, '169 taps on your links'],
  ])('%i taps, %i on top', (total, taps, answer) =>
    expect(
      read({
        linkTaps: {
          total,
          countedSince: '2026-11-01',
          removedTaps: 0,
          rows: [{ linkId: 'menu', label: 'Menu', iconKey: null, taps }],
        },
      }).links?.answer,
    ).toBe(answer),
  )
  it('says when counting began', () =>
    expect(read().links?.hint).toBe('Counted from Nov 1'))
})
it.each([
  [1, 'The 1 scan came from the QR code.'],
  [2, 'Both scans came from the QR code.'],
  [3, 'All 3 scans came from the QR code.'],
])('says where %i scans from one code came from', (qr, channel) => {
  const patterns = { channels: { qr, nfc: 0 }, busiest: null }
  expect(portalResultsQuietLines({ ...data, scanPatterns: patterns }, true).channel).toBe(
    channel,
  )
})
it('says one QR scan in the singular beside the NFC tag', () => {
  const patterns = { channels: { qr: 1, nfc: 5 }, busiest: null }
  expect(portalResultsQuietLines({ ...data, scanPatterns: patterns }, true).channel).toBe(
    '1 scan came from the QR code and 5 from the NFC tag.',
  )
})
it('never says a link has no name', () => {
  expect(portalLinkName('  ')).toBe('Untitled link')
  expect(portalLinkName('Menu')).toBe('Menu')
})
it('says three quiet observations in plain English', () =>
  expect(portalResultsQuietLines(data, true)).toEqual({
    channel: '380 scans came from the QR code and 32 from the NFC tag.',
    language:
      'Customers who rated read the page mostly in English (58%), then Bulgarian (24%).',
    busiest: 'Busiest around 12–2 pm and 7–9 pm, and on Saturdays.',
  }))

it('does not suggest collecting ratings on a switched Portal', () => {
  const noRatings = { ...data, kpis: { ...data.kpis, ratings: resultsCount(0, null) } }
  const result = portalResultsCheckIn(noRatings, { ...place, skipPrivateRating: true })
  expect(result.happy.lines).toEqual([])
})

it('does not describe rating-first Google opens on a switched Portal', () => {
  const switched = { ...place, skipPrivateRating: true }
  const zero = { ...data, kpis: { ...data.kpis, googleOpens: resultsCount(0, null) } }
  expect(portalResultsCheckIn(zero, switched).google.lines).toEqual([])
  const history = {
    ...data,
    kpis: { ...data.kpis, googleOpens: resultsCount(2, null) },
    engagementFunnel: { ...data.engagementFunnel!, ratings: 3 },
  }
  expect(portalResultsCheckIn(history, switched).google.lines).toEqual([
    'We can’t see whether they posted a review.',
  ])
})
