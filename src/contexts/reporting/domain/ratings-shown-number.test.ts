import { describe, expect, it } from 'vitest'
import { readShownNumbers, type RecordedShownNumber } from './ratings-shown-number'

const at = (iso: string): Date => new Date(iso)
const record = (
  iso: string,
  averageRating: number | null,
  reviewCount: number,
): RecordedShownNumber => ({ at: at(iso), averageRating, reviewCount })

const WINDOW = {
  timezone: 'UTC',
  windowFrom: at('2026-11-03T00:00:00Z'),
  windowTo: at('2026-12-01T00:00:00Z'),
}

describe('readShownNumbers', () => {
  it('starts at the number in force when the window opened, then each change', () => {
    const read = readShownNumbers({
      ...WINDOW,
      comparison: 'off',
      records: [
        record('2026-10-01T08:00:00Z', 4.2, 200),
        record('2026-10-20T08:00:00Z', 4.3, 205),
        record('2026-11-12T09:00:00Z', 4.4, 212),
      ],
    })
    expect(read.steps).toEqual([
      { atLocalDate: '2026-10-20', rating: 4.3, reviewCount: 205 },
      { atLocalDate: '2026-11-12', rating: 4.4, reviewCount: 212 },
    ])
    expect(read.recordedSince).toBeNull()
    expect(read.comparison).toEqual({ status: 'off' })
  })

  it('says when recording began after the window opened, never a number before it', () => {
    const read = readShownNumbers({
      ...WINDOW,
      comparison: 'off',
      records: [record('2026-11-10T08:00:00Z', 4.4, 212)],
    })
    expect(read.steps).toEqual([
      { atLocalDate: '2026-11-10', rating: 4.4, reviewCount: 212 },
    ])
    expect(read.recordedSince).toBe('2026-11-10')
  })

  it('has no steps and no start when nothing was ever recorded', () => {
    const read = readShownNumbers({ ...WINDOW, comparison: 'off', records: [] })
    expect(read).toEqual({
      steps: [],
      recordedSince: null,
      comparison: { status: 'off' },
    })
  })

  it('leaves a change after the window out of it', () => {
    const read = readShownNumbers({
      ...WINDOW,
      comparison: 'off',
      records: [
        record('2026-10-20T08:00:00Z', 4.3, 205),
        record('2026-12-01T08:00:00Z', 4.5, 230),
      ],
    })
    expect(read.steps).toEqual([
      { atLocalDate: '2026-10-20', rating: 4.3, reviewCount: 205 },
    ])
  })

  it('rounds a float artefact to the tenth Google showed', () => {
    const read = readShownNumbers({
      ...WINDOW,
      comparison: 'off',
      records: [record('2026-10-20T08:00:00Z', 4.300000190734863, 205)],
    })
    expect(read.steps[0]?.rating).toBe(4.3)
  })

  it('compares with the number in force when the earlier window ended', () => {
    const read = readShownNumbers({
      ...WINDOW,
      comparison: { at: at('2026-11-03T00:00:00Z') },
      records: [
        record('2026-10-01T08:00:00Z', 4.2, 200),
        record('2026-10-20T08:00:00Z', 4.3, 205),
        record('2026-11-12T09:00:00Z', 4.4, 212),
      ],
    })
    expect(read.comparison).toEqual({
      status: 'ready',
      point: { atLocalDate: '2026-10-20', rating: 4.3, reviewCount: 205 },
    })
  })

  it('has nothing earlier to compare with before the first record', () => {
    const read = readShownNumbers({
      ...WINDOW,
      comparison: { at: at('2026-10-01T00:00:00Z') },
      records: [record('2026-11-10T08:00:00Z', 4.4, 212)],
    })
    expect(read.comparison).toEqual({ status: 'no_earlier_records' })
    expect(read.recordedSince).toBe('2026-11-10')
  })

  it('carries a comparison that is not offered through', () => {
    const read = readShownNumbers({ ...WINDOW, comparison: 'unavailable', records: [] })
    expect(read.comparison).toEqual({ status: 'unavailable' })
  })

  it('names the local day of a record in the Property zone', () => {
    const read = readShownNumbers({
      ...WINDOW,
      timezone: 'America/Los_Angeles',
      windowFrom: at('2026-11-03T08:00:00Z'),
      comparison: 'off',
      records: [record('2026-11-12T03:00:00Z', 4.4, 212)],
    })
    expect(read.steps[0]?.atLocalDate).toBe('2026-11-11')
  })
})
