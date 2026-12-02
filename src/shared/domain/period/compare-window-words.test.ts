import { describe, expect, it } from 'vitest'
import {
  compareKeyWords,
  dayWords,
  pairSentence,
  windowDays,
  windowWords,
} from './compare-window-words'

const win = (startLocalDate: string, endLocalDate: string) => ({
  startLocalDate,
  endLocalDate,
})

describe('windowWords', () => {
  it('writes a window inside a month with one month name', () => {
    expect(windowWords(win('2026-08-01', '2026-08-31'))).toBe('Aug 1 – 31')
  })

  it('writes both months when the window crosses one', () => {
    expect(windowWords(win('2026-10-05', '2026-11-01'))).toBe('Oct 5 – Nov 1')
  })

  it('adds the year after, and inside a window that crosses the new year', () => {
    expect(windowWords(win('2025-11-02', '2025-11-29'), true)).toBe('Nov 2 – 29, 2025')
    expect(windowWords(win('2025-12-20', '2026-01-10'))).toBe('Dec 20, 2025 – Jan 10')
  })

  it('refuses text that is not a local date', () => {
    expect(() => windowWords(win('Aug 1', '2026-08-02'))).toThrow(RangeError)
  })
})

describe('dayWords and windowDays', () => {
  it('words one day and counts both ends', () => {
    expect(dayWords('2026-10-31')).toBe('Oct 31')
    expect(dayWords('2025-10-31', true)).toBe('Oct 31, 2025')
    expect(windowDays(win('2026-08-01', '2026-08-31'))).toBe(31)
    expect(windowDays(win('2026-02-01', '2026-02-28'))).toBe(28)
  })
})

describe('compareKeyWords', () => {
  it('adds the lengths only when they differ', () => {
    const differ = compareKeyWords(
      win('2026-08-01', '2026-08-31'),
      win('2026-11-01', '2026-11-30'),
      2026,
    )
    expect(differ.shown).toBe('Aug 1 – 31 · 31 days')
    expect(differ.compared).toBe('Nov 1 – 30 · 30 days')
    expect(differ.lengthsDiffer).toBe(true)

    const same = compareKeyWords(
      win('2026-11-02', '2026-11-29'),
      win('2026-10-05', '2026-11-01'),
      2026,
    )
    expect(same.shown).toBe('Nov 2 – 29')
    expect(same.compared).toBe('Oct 5 – Nov 1')
    expect(same.lengthsDiffer).toBe(false)
  })

  it('adds the year to both chips when either window is not this year', () => {
    const words = compareKeyWords(
      win('2026-11-02', '2026-11-29'),
      win('2025-11-03', '2025-11-30'),
      2026,
    )
    expect(words.shown).toBe('Nov 2 – 29, 2026')
    expect(words.compared).toBe('Nov 3 – 30, 2025')
  })

  it('never says before or earlier', () => {
    const words = compareKeyWords(
      win('2026-08-01', '2026-08-31'),
      win('2026-11-01', '2026-11-30'),
      2026,
    )
    expect(`${words.shown} ${words.compared}`).not.toMatch(/before|earlier|previous/iu)
  })
})

describe('pairSentence', () => {
  it('puts the shown period first and the lengths last', () => {
    const words = compareKeyWords(
      win('2026-08-01', '2026-08-31'),
      win('2026-11-01', '2026-11-30'),
      2026,
    )
    expect(pairSentence(words, 'Aug 1 – 31', 'Nov 1 – 30')).toBe(
      'Aug 1 – 31 against Nov 1 – 30 · 31 days against 30',
    )
  })
})
