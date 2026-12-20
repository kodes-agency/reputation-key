import { describe, expect, it } from 'vitest'
import {
  compareGuestVoiceImports,
  type ImportMeasures,
} from './guest-voice-refresh-comparison.test-fixtures'

const off: ImportMeasures = {
  completionsPerMinute: 300,
  writerTransactionP95Ms: 200,
  settlementP95Ms: 1_900_000,
}
const pair = (change: Partial<ImportMeasures> = {}) => ({
  off,
  on: { ...off, ...change },
})

describe('paired Guest voice import release checks', () => {
  it('accepts the exact throughput and latency limits', () => {
    const atLimit = pair({
      completionsPerMinute: 285,
      writerTransactionP95Ms: 220,
      settlementP95Ms: 2_090_000,
    })
    expect(compareGuestVoiceImports([atLimit, pair(), atLimit], 3, {}).decision).toBe(
      'pass',
    )
  })

  it.each([
    { completionsPerMinute: 284.999 },
    { writerTransactionP95Ms: 220.001 },
    { settlementP95Ms: 2_090_001 },
  ])('repeats a single breach and holds a repeated one before rounding %o', (change) => {
    const bad = pair(change)
    expect(compareGuestVoiceImports([bad, pair(), pair()], 3, {}).decision).toBe('repeat')
    expect(compareGuestVoiceImports([bad, bad, pair()], 3, {}).decision).toBe('hold')
  })

  it('withholds judgment on a smoke run and holds incomplete or unstable controls', () => {
    expect(compareGuestVoiceImports([pair()], 1, {}).decision).toBe('not_judged')
    expect(compareGuestVoiceImports([pair(), pair()], 3, {}).decision).toBe('hold')
    const variable = { ...off, completionsPerMinute: 284 }
    const result = compareGuestVoiceImports(
      [pair(), pair(), { off: variable, on: variable }],
      3,
      {},
    )
    expect(result.decision).toBe('hold')
    expect(result.statistics.completionsPerMinute.verdict).toBe('inconclusive')
    expect(
      compareGuestVoiceImports([pair(), pair(), pair({ settlementP95Ms: null })], 3, {})
        .decision,
    ).toBe('hold')
  })

  it('does not pass otherwise fast runs with incomplete reads or lost work', () => {
    const runs = [pair(), pair(), pair()]
    for (const reason of [
      'unansweredDetails',
      'unansweredPages',
      'lostWork',
      'newTimeouts',
      'overlappingReads',
      'missingLockSamples',
    ]) {
      expect(compareGuestVoiceImports(runs, 3, { [reason]: 1 }).decision).toBe('hold')
    }
  })
})
