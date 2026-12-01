import { describe, expect, it } from 'vitest'
import { funnelOf } from './portal-results-funnel-model'
import {
  RESULTS_COMPARE_OFF,
  RESULTS_HEALTHY,
  RESULTS_MATCHED,
  RESULTS_NOTHING_EARLIER,
  RESULTS_THIN,
} from './portal-results-stories-data'

const byKey = (funnel: ReturnType<typeof funnelOf>) =>
  Object.fromEntries(funnel.rows.map((row) => [row.key, row]))

describe('funnelOf', () => {
  it('puts the earlier period beside every row while comparing, with a change in numbers', () => {
    const funnel = funnelOf(RESULTS_HEALTHY)
    const rows = byKey(funnel)

    expect(funnel).toMatchObject({
      comparing: true,
      label: 'vs Aug 6 – Sep 2',
      earlierSentence: 'Earlier column: Aug 6 – Sep 2.',
      matchedDays: null,
    })
    expect(funnel.rows.map((row) => row.key)).toEqual([
      'scans',
      'ratings',
      'googleOpens',
      'notes',
      'taps',
    ])
    expect(rows.scans).toMatchObject({ value: 412, earlier: 381 })
    // 31 more scans than 381 is inside ordinary ups and downs: shown, in grey.
    expect(rows.scans?.change).toMatchObject({
      diff: 31,
      percent: expect.any(Number),
      noise: true,
    })
    expect(rows.ratings).toMatchObject({
      value: 118,
      earlier: 103,
      share: '29% of scans',
    })
    expect(rows.ratings?.earlierShare).toBe('27% of scans')
    expect(rows.googleOpens).toMatchObject({
      value: 64,
      share: '54% of those who rated',
    })
    expect(rows.notes?.change).toMatchObject({ diff: 2, noise: true })
  })

  it('gives a move well beyond ordinary ups and downs its colour', () => {
    const busier = {
      ...RESULTS_HEALTHY,
      kpis: {
        ...RESULTS_HEALTHY.kpis,
        scans: { ...RESULTS_HEALTHY.kpis.scans, value: 640 },
      },
    }

    expect(byKey(funnelOf(busier)).scans?.change).toMatchObject({
      diff: 259,
      noise: false,
    })
  })

  it('gives the change of a share in percentage points, from 5 guests in each period', () => {
    const rows = byKey(funnelOf(RESULTS_HEALTHY))

    expect(rows.ratings?.shareChange).toMatchObject({ status: 'change', diffPoints: 2 })
    expect(rows.googleOpens?.shareChange).toMatchObject({ status: 'change' })
  })

  it('shows one period and no earlier figures while the Compare switch is off', () => {
    const funnel = funnelOf(RESULTS_COMPARE_OFF)

    expect(funnel).toMatchObject({ comparing: false, label: null })
    for (const row of funnel.rows) {
      expect(row).toMatchObject({
        earlier: null,
        earlierShare: null,
        change: null,
        shareChange: null,
      })
    }
    expect(byKey(funnel).ratings?.share).toBe('29% of scans')
  })

  it('reads the days both periods have when counting began part-way, and says how many', () => {
    const funnel = funnelOf(RESULTS_MATCHED)

    expect(funnel.matchedDays).toBe(14)
    expect(funnel.label).toBe('vs the same 14 days (Aug 20 – Sep 2)')
    expect(funnel.earlierSentence).toBe(
      'Earlier column: the same 14 days, Aug 20 – Sep 2.',
    )
    expect(byKey(funnel).scans).toMatchObject({ value: 214, earlier: 158 })
  })

  it('has no earlier figures when nothing earlier exists, and keeps the period itself', () => {
    const funnel = funnelOf(RESULTS_NOTHING_EARLIER)

    expect(funnel.comparing).toBe(false)
    expect(byKey(funnel).scans?.value).toBe(412)
  })

  it('keeps a handful of events as counts: no share change below 5 in a period', () => {
    const rows = byKey(funnelOf(RESULTS_THIN))

    expect(rows.scans).toMatchObject({ value: 3, earlier: 1 })
    expect(rows.ratings?.shareChange).toBeNull()
    expect(rows.googleOpens?.shareChange).toBeNull()
  })

  it('prints counts, not a percentage, while fewer than 5 guests are behind a share', () => {
    const rows = byKey(
      funnelOf({
        ...RESULTS_HEALTHY,
        kpis: {
          ...RESULTS_HEALTHY.kpis,
          scans: { ...RESULTS_HEALTHY.kpis.scans, value: 2, priorValue: 4 },
          ratings: { ...RESULTS_HEALTHY.kpis.ratings, value: 1, priorValue: 2 },
        },
      }),
    )

    expect(rows.ratings?.share).toBe('1 of 2 scans')
    expect(rows.ratings?.earlierShare).toBe('2 of 4 scans')
  })

  it('leaves out link taps when the Portal has none to show, and never compares them', () => {
    expect(byKey(funnelOf(RESULTS_THIN)).taps).toBeUndefined()
    expect(byKey(funnelOf(RESULTS_HEALTHY)).taps).toMatchObject({
      value: 169,
      earlier: null,
      change: null,
    })
  })
})
