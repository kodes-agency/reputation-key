// The load test and its planted failures use the same release decision. A short
// rehearsal and an incomplete set of pairs must never pass the full release gate.
import { quantile } from '../replay/capacity-report.test-fixtures'

/** Maximum regressions per pair, also the maximum acceptable control spread. */
export const TOLERANCES = {
  completionsPerMinute: { better: 'higher', limit: 0.05 },
  writerTransactionP95Ms: { better: 'lower', limit: 0.1 },
  settlementP95Ms: { better: 'lower', limit: 0.1 },
} as const
type ComparedKey = keyof typeof TOLERANCES

export type ImportMeasures = Readonly<Record<ComparedKey, number | null>>
type Pair = Readonly<{ off: ImportMeasures; on: ImportMeasures }>

/** One compared statistic across the pairs: values, paired ratios, control spread, verdict. */
function judge(key: ComparedKey, pairs: readonly Pair[], judged: boolean) {
  const { better, limit } = TOLERANCES[key]
  const offValues = pairs.map((pair) => pair.off[key])
  const onValues = pairs.map((pair) => pair.on[key])
  const known = [...offValues, ...onValues].every(
    (value) => value !== null && Number.isFinite(value) && value > 0,
  )
  const offs = offValues.filter((value): value is number => value !== null)
  const ratios = pairs.map((_, index) => {
    const off = offValues[index] ?? null
    const on = onValues[index] ?? null
    return off === null || on === null || off === 0 ? null : on / off
  })
  const worse = (ratio: number | null) =>
    ratio !== null && (better === 'higher' ? ratio < 1 - limit : ratio > 1 + limit)
  const breaches = ratios.filter(worse).length
  const controlSpread =
    offs.length < 2 ? null : (Math.max(...offs) - Math.min(...offs)) / quantile(offs, 0.5)
  const verdict = !judged
    ? 'not_judged'
    : !known || controlSpread === null || controlSpread > limit
      ? 'inconclusive'
      : breaches === 0
        ? 'pass'
        : breaches === 1 && pairs.length > 1
          ? 'repeat'
          : 'breach'
  return {
    better,
    limit,
    n: pairs.length,
    off: offValues,
    on: onValues,
    ratios: ratios.map((value) => (value === null ? null : round3(value))),
    controlSpread: controlSpread === null ? null : round3(controlSpread),
    breaches,
    verdict,
  }
}

const round3 = (value: number) => Math.round(value * 1_000) / 1_000

export function compareGuestVoiceImports(
  complete: readonly Pair[],
  expectedPairs: number,
  holds: Readonly<Record<string, number>>,
) {
  const judged = expectedPairs > 1
  const statistics = {
    completionsPerMinute: judge('completionsPerMinute', complete, judged),
    writerTransactionP95Ms: judge('writerTransactionP95Ms', complete, judged),
    settlementP95Ms: judge('settlementP95Ms', complete, judged),
  }
  const verdicts = Object.values(statistics).map((statistic) => statistic.verdict)
  const held = Object.values(holds).some((count) => count > 0)
  const decision = !judged
    ? 'not_judged'
    : held ||
        complete.length !== expectedPairs ||
        verdicts.some((v) => v === 'breach' || v === 'inconclusive')
      ? 'hold'
      : verdicts.includes('repeat')
        ? 'repeat'
        : 'pass'
  return { pairs: complete.length, statistics, holds, decision }
}
