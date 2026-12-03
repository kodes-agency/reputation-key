// "How do they find you?": where people found the Property, Search or Maps, phone or computer.
import type {
  GooglePerformanceMetricKey,
  PropertyGooglePerformanceReportV2,
} from '#/shared/google-contracts/google-performance-report-contract'
import {
  googlePerformanceComparisonReady,
  googlePerformanceFigures,
  number,
} from './google-performance-words'
import { googlePerformanceBeforeWords } from './google-performance-baseline-words'

// ── "How do they find you?" ───────────────────────────────────────────────────

const sentenceCase = (text: string): string =>
  text.charAt(0).toUpperCase() + text.slice(1)

const PHONE_LEAN = 0.6

const MAPS_LEAN = 0.55

const SHARE_MOVE = 0.03

export type GooglePerformanceShare = Readonly<{
  /** The first side's share of both, 0 to 1. */
  share: number
  /** The same share in the comparison, or null without one. */
  before: number | null
  first: number
  second: number
}>

export type GooglePerformanceDiscovery = Readonly<{
  maps: GooglePerformanceShare
  device: GooglePerformanceShare
  answer: string
  hint: string
}>

const shareOf = (first: number, second: number): number =>
  first + second > 0 ? first / (first + second) : 0

export const googlePerformancePercentOf = (share: number): string =>
  `${Math.round(share * 100)}%`

function shareFor(
  report: PropertyGooglePerformanceReportV2,
  firstKey: GooglePerformanceMetricKey,
  secondKey: GooglePerformanceMetricKey,
  ready: boolean,
): GooglePerformanceShare {
  const first = googlePerformanceFigures(report, firstKey)
  const second = googlePerformanceFigures(report, secondKey)
  const hasBefore = ready && first.comparison !== null && second.comparison !== null
  return {
    first: first.current ?? 0,
    second: second.current ?? 0,
    share: shareOf(first.current ?? 0, second.current ?? 0),
    before: hasBefore ? shareOf(first.comparison ?? 0, second.comparison ?? 0) : null,
  }
}

export function googlePerformanceDiscovery(
  report: PropertyGooglePerformanceReportV2,
): GooglePerformanceDiscovery {
  const ready = googlePerformanceComparisonReady(report)
  const maps = shareFor(report, 'views_maps', 'views_search', ready)
  const device = shareFor(report, 'views_phone', 'views_computer', ready)
  const where =
    maps.share >= MAPS_LEAN
      ? 'Mostly on Maps'
      : maps.share <= 1 - MAPS_LEAN
        ? 'Mostly on Search'
        : 'On Search and Maps alike'
  const from =
    device.share >= PHONE_LEAN
      ? ', from phones'
      : device.share <= 1 - PHONE_LEAN
        ? ', from computers'
        : ''
  return {
    maps,
    device,
    answer: `${where}${from}`,
    hint: discoveryHint(report, maps, device),
  }
}

function discoveryHint(
  report: PropertyGooglePerformanceReportV2,
  maps: GooglePerformanceShare,
  device: GooglePerformanceShare,
): string {
  if (maps.before === null || device.before === null)
    return `${number(maps.first)} views on Maps and ${number(maps.second)} on Search.`
  const moves: string[] = []
  if (Math.abs(maps.share - maps.before) >= SHARE_MOVE)
    moves.push(
      `Maps ${maps.share > maps.before ? 'up' : 'down'} from ${googlePerformancePercentOf(maps.before)}`,
    )
  if (Math.abs(device.share - device.before) >= SHARE_MOVE)
    moves.push(
      `phones ${device.share > device.before ? 'up' : 'down'} from ${googlePerformancePercentOf(device.before)}`,
    )
  if (moves.length > 0) return `${sentenceCase(moves.join('; '))}.`
  const pct = googlePerformancePercentOf
  if (pct(maps.share) === pct(maps.before) && pct(device.share) === pct(device.before))
    return `The same split as ${googlePerformanceBeforeWords(report)}.`
  return `Almost the same as ${googlePerformanceBeforeWords(report)}: Maps ${pct(maps.share)} against ${pct(maps.before)}, phones ${pct(device.share)} against ${pct(device.before)}.`
}
